import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/blue.css";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import interactionPlugin from "@fullcalendar/react/interaction";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import QuestionBankModal from "../components/QuestionBankModal";
import QuizPlayerModal from "../components/QuizPlayerModal";
import QuizResultsModal from "../components/QuizResultsModal";
import { subscribeToEvents } from "../utils/sse";
import { canInPortal, canAnyInPortal } from "../utils/rbac";
import "./CalendarPage.css";

const EXAM_TYPES = ["Online", "Offline"];

const EXAM_TYPE_COLORS = {
  Online: { bg: "#fde8e8", border: "transparent", text: "#7f1d1d", dot: "#dc2626" },
  Offline: { bg: "#e0f2fe", border: "transparent", text: "#0c4a6e", dot: "#0284c7" },
};

function getTestExamMode(test) {
  return test?.isOnlineQuiz || test?.examType === "Online" ? "Online" : "Offline";
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toDateInput(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toTimeInput(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function createInitialForm() {
  const now = new Date();
  return {
    cohortKey: "",
    title: "Test 1",
    examType: "Offline",
    date: toDateInput(now),
    startTime: toTimeInput(now),
    room: "",
    maxMarks: "20",
    instructions: "",
    isOnlineQuiz: false,
    questionCount: "1",
    durationMinutes: "1",
  };
}

const CLASS_TYPE_COLORS = {
  Theory: { bg: "#eef1f4", border: "transparent", text: "#1e293b", dot: "#64748b" },
  Lab: { bg: "#e8f0fc", border: "transparent", text: "#1e293b", dot: "#0057d2" },
};

const CALENDAR_VIEWS = [
  { id: "dayGridMonth", label: "Month" },
  { id: "timeGridWeek", label: "Week" },
  { id: "timeGridDay", label: "Day" },
  { id: "listMonth", label: "List" },
];

function CalendarPage({ user, token, onOpenAttendance }) {
  const role = user?.role;
  const isFaculty = role === "faculty";
  const isStudent = role === "student";
  const calendarRef = useRef(null);
  const [activeView, setActiveView] = useState("dayGridMonth");
  const [calendarTitle, setCalendarTitle] = useState("");

  const [tests, setTests] = useState([]);
  const [timetableSlots, setTimetableSlots] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [eventCategoryFilter, setEventCategoryFilter] = useState("ALL"); // ALL | CLASSES | TESTS
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL"); // ALL | ONLINE | OFFLINE | THEORY | LAB

  const [selectedTest, setSelectedTest] = useState(null);
  const [selectedClass, setSelectedClass] = useState(null);
  const [modalMode, setModalMode] = useState(null); // null | "create" | "edit"
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [startingQuiz, setStartingQuiz] = useState(false);
  const [showQuestionBank, setShowQuestionBank] = useState(false);
  const [activeQuizAttempt, setActiveQuizAttempt] = useState(null);
  const [resultsTest, setResultsTest] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState(createInitialForm);

  const canReadTests = canAnyInPortal(user, ["tests:read", "tests:create"], role);
  const canReadTimetable = canInPortal(user, "timetable:read", role);
  const canCreateTests = isFaculty && canInPortal(user, "tests:create", role);
  const canPublishTests = isFaculty && canInPortal(user, "tests:publish", role);
  const canAccessQuestionBank =
    isFaculty && canAnyInPortal(user, ["questions:read", "questions:write"], role);
  const canMarkAttendance = isFaculty && canInPortal(user, "attendance:mark", role);
  const canViewTestResults = canInPortal(user, "tests:read", role);
  const canAttemptTests = isStudent && canInPortal(user, "tests:attempt", role);
  const canFetchAllocations = isFaculty && (canCreateTests || canAccessQuestionBank);

  const fetchCalendarData = useCallback(async () => {
    const endpoint = isFaculty ? "/api/faculty/scheduled-tests" : "/api/student/scheduled-tests";
    const ttEndpoint = isFaculty ? "/api/faculty/timetable" : "/api/student/timetable";
    const reqs = [
      canReadTests
        ? fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } }).then(async (r) => {
            const d = await r.json().catch(() => ({}));
            if (r.status === 403) return { tests: [] };
            if (!r.ok) throw new Error(d.message || `Failed to load scheduled tests (${r.status})`);
            return d;
          })
        : Promise.resolve({ tests: [] }),
      canReadTimetable
        ? fetch(ttEndpoint, { headers: { Authorization: `Bearer ${token}` } })
            .then(async (r) => {
              const d = await r.json().catch(() => ({}));
              return r.ok ? d : { slots: [] };
            })
            .catch(() => ({ slots: [] }))
        : Promise.resolve({ slots: [] }),
    ];
    if (canFetchAllocations) {
      reqs.push(
        fetch("/api/faculty/allocations", { headers: { Authorization: `Bearer ${token}` } }).then(
          async (r) => {
            const d = await r.json().catch(() => ({}));
            if (r.status === 403) return { programmes: [] };
            if (!r.ok) throw new Error(d.message || `Failed to load allocations (${r.status})`);
            return d;
          }
        )
      );
    }

    const [testsData, ttData, allocData] = await Promise.all(reqs);
    const flatAllocations = allocData
      ? (allocData.programmes || []).flatMap((p) =>
          (p.allocations || []).map((a) => ({
            ...a,
            programmeId: p.programme?._id || "",
            programmeCode: p.programme?.programmeCode || "",
            subjectId: a.subject?._id || "",
            subjectCode: a.subject?.subjectCode || "",
            subjectName: a.subject?.name || "",
          }))
        )
      : null;

    return {
      tests: testsData.tests || [],
      slots: ttData?.slots || [],
      flatAllocations,
    };
  }, [canFetchAllocations, canReadTests, canReadTimetable, isFaculty, token]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { tests: loadedTests, slots: loadedSlots, flatAllocations } = await fetchCalendarData();
      setTests(loadedTests);
      setTimetableSlots(loadedSlots);
      if (flatAllocations) {
        setAllocations(flatAllocations);
      }
    } catch (err) {
      setError(err.message || "Unable to load calendar.");
    } finally {
      setLoading(false);
    }
  }, [fetchCalendarData]);

  useEffect(() => {
    let active = true;
    fetchCalendarData()
      .then(({ tests: loadedTests, slots: loadedSlots, flatAllocations }) => {
        if (!active) return;
        setTests(loadedTests);
        setTimetableSlots(loadedSlots);
        if (flatAllocations) setAllocations(flatAllocations);
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || "Unable to load calendar.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCalendarData]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    const unsubscribe = subscribeToEvents(token, {
      calendar_update: async () => {
        try {
          const { tests: loadedTests, slots: loadedSlots, flatAllocations } =
            await fetchCalendarData();
          if (!active) return;
          setTests(loadedTests);
          setTimetableSlots(loadedSlots);
          if (flatAllocations) setAllocations(flatAllocations);
          setSelectedTest((prev) => {
            if (!prev) return null;
            const updated = loadedTests.find((t) => t.id === prev.id);
            return updated || null;
          });
        } catch {
          // ignore transient refresh failure
        }
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [token, fetchCalendarData]);

  const cohortOptions = useMemo(() => {
    const map = new Map();
    for (const al of allocations) {
      const batchVal = al.batch || "ALL";
      const key = `${al.programmeId}|${al.subjectId}|${al.academicYear}|${al.semester}|${al.division}|${batchVal}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          programmeId: al.programmeId,
          programmeCode: al.programmeCode,
          subjectId: al.subjectId,
          subjectCode: al.subjectCode,
          subjectName: al.subjectName,
          academicYear: al.academicYear,
          semester: al.semester,
          division: al.division,
          batch: batchVal,
          label: `${al.subjectCode} · ${al.subjectName} — ${al.programmeCode} Div ${al.division}${batchVal !== "ALL" ? ` (${batchVal})` : ""}`,
        });
      }
    }
    return Array.from(map.values());
  }, [allocations]);

  const facultySubjects = useMemo(() => {
    const map = new Map();
    for (const al of allocations) {
      if (al.subjectId && !map.has(al.subjectId)) {
        map.set(al.subjectId, {
          subjectId: al.subjectId,
          subjectCode: al.subjectCode,
          subjectName: al.subjectName,
        });
      }
    }
    return Array.from(map.values());
  }, [allocations]);

  const subjectFilterOptions = useMemo(() => {
    const map = new Map();
    for (const t of tests) {
      if (t.subjectCode && !map.has(t.subjectCode)) {
        map.set(t.subjectCode, `${t.subjectCode} · ${t.subjectName || ""}`);
      }
    }
    for (const s of timetableSlots) {
      if (s.subjectCode && !map.has(s.subjectCode)) {
        map.set(s.subjectCode, `${s.subjectCode} · ${s.subjectName || ""}`);
      }
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [tests, timetableSlots]);

  const filteredTests = useMemo(() => {
    if (eventCategoryFilter === "CLASSES") return [];
    if (typeFilter === "THEORY" || typeFilter === "LAB") return [];
    return tests.filter((t) => {
      if (subjectFilter !== "ALL" && t.subjectCode !== subjectFilter) return false;
      const mode = getTestExamMode(t);
      if (typeFilter === "ONLINE" && mode !== "Online") return false;
      if (typeFilter === "OFFLINE" && mode !== "Offline") return false;
      return true;
    });
  }, [tests, subjectFilter, typeFilter, eventCategoryFilter]);

  const filteredTimetableSlots = useMemo(() => {
    if (eventCategoryFilter === "TESTS") return [];
    if (typeFilter === "ONLINE" || typeFilter === "OFFLINE") return [];
    return timetableSlots.filter((s) => {
      if (subjectFilter !== "ALL" && s.subjectCode !== subjectFilter) return false;
      if (typeFilter === "THEORY" && s.type !== "Theory") return false;
      if (typeFilter === "LAB" && s.type !== "Lab") return false;
      return true;
    });
  }, [timetableSlots, subjectFilter, typeFilter, eventCategoryFilter]);

  const calendarEvents = useMemo(() => {
    const testEvents = filteredTests.map((t) => {
      const mode = getTestExamMode(t);
      const palette = EXAM_TYPE_COLORS[mode] || EXAM_TYPE_COLORS.Offline;
      return {
        id: String(t.id),
        title: `${t.subjectCode} · ${t.title}`,
        start: t.startTime,
        end: t.endTime,
        classNames: ["cal-ev", "cal-ev-test"],
        backgroundColor: "transparent",
        borderColor: "transparent",
        textColor: palette.text,
        extendedProps: { test: t, palette },
      };
    });

    const classEvents = filteredTimetableSlots.map((slot) => {
      const palette = CLASS_TYPE_COLORS[slot.type] || CLASS_TYPE_COLORS.Theory;
      return {
        id: `tt-${slot.id}`,
        title: `${slot.subjectCode} · ${slot.type}`,
        daysOfWeek: [slot.dayOfWeek],
        startTime: slot.startTime,
        endTime: slot.endTime,
        editable: false,
        durationEditable: false,
        classNames: ["cal-ev", "cal-ev-class", slot.type === "Lab" ? "cal-ev-lab" : "cal-ev-theory"],
        backgroundColor: "transparent",
        borderColor: "transparent",
        textColor: palette.text,
        extendedProps: { timetableSlot: slot, palette },
      };
    });

    return [...classEvents, ...testEvents];
  }, [filteredTests, filteredTimetableSlots]);

  const upcomingTests = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return filteredTests
      .filter((t) => new Date(t.endTime) >= startOfToday)
      .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  }, [filteredTests]);

  function openCreateModal(startObj = null, endObj = null, preset = null) {
    if (!canCreateTests) return;
    const now = new Date();
    const targetDate = startObj ? toDateInput(startObj) : toDateInput(now);
    const hasSpecificTime =
      startObj &&
      (startObj.getHours() !== 0 || startObj.getMinutes() !== 0) &&
      endObj;
    const startTime = hasSpecificTime ? toTimeInput(startObj) : toTimeInput(now);
    const selectedMins = hasSpecificTime
      ? Math.round((endObj.getTime() - startObj.getTime()) / 60000)
      : 0;
    const durationMinutes = selectedMins >= 1 ? String(selectedMins) : "1";

    setFormError("");
    setSelectedTest(null);
    setModalMode("create");
    const initialExamType = preset?.isOnlineQuiz ? "Online" : preset?.examType === "Online" ? "Online" : "Offline";
    setForm({
      cohortKey: preset?.cohortKey || cohortOptions[0]?.key || "",
      title: preset?.title || "Test 1",
      examType: initialExamType,
      date: targetDate,
      startTime,
      room: "",
      maxMarks: "20",
      instructions: "",
      isOnlineQuiz: initialExamType === "Online",
      questionCount: "1",
      durationMinutes,
    });
  }

  function openEditModal(test) {
    if (!canCreateTests) return;
    const s = new Date(test.startTime);
    const e = new Date(test.endTime);
    const computedMins = Math.max(1, Math.round((e.getTime() - s.getTime()) / 60000));
    const durationMinutes = test.durationMinutes ? String(test.durationMinutes) : String(computedMins);
    const mode = getTestExamMode(test);
    setFormError("");
    setModalMode("edit");
    setForm({
      cohortKey: "",
      title: test.title,
      examType: mode,
      date: toDateInput(s),
      startTime: toTimeInput(s),
      room: test.room || "",
      maxMarks: test.maxMarks !== null && test.maxMarks !== undefined ? String(test.maxMarks) : "",
      instructions: test.instructions || "",
      isOnlineQuiz: mode === "Online",
      questionCount: String(test.questionCount || 1),
      durationMinutes,
    });
  }

  async function handleEventDropOrResize(info) {
    if (!canCreateTests) {
      info.revert();
      return;
    }
    const test = info.event.extendedProps?.test;
    if (!test) {
      info.revert();
      return;
    }
    const newStart = info.event.start;
    const newEnd = info.event.end || new Date(newStart.getTime() + 60 * 60 * 1000);

    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          startTime: newStart.toISOString(),
          endTime: newEnd.toISOString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to reschedule (${res.status})`);
      setToast(data.message || `Rescheduled "${test.title}"`);
      await loadData();
    } catch (err) {
      info.revert();
      setError(err.message || "Unable to reschedule test.");
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canCreateTests) return;
    setFormError("");
    const startIso = new Date(`${form.date}T${form.startTime}:00`);
    const durMins = Number(form.durationMinutes);
    if (!Number.isFinite(durMins) || durMins < 1) {
      setFormError("Please enter a valid duration in minutes.");
      return;
    }
    const endIso = new Date(startIso.getTime() + durMins * 60 * 1000);
    if (Number.isNaN(startIso.getTime()) || Number.isNaN(endIso.getTime())) {
      setFormError("Please enter a valid date and time.");
      return;
    }

    setSaving(true);
    try {
      if (modalMode === "create") {
        const cohort = cohortOptions.find((c) => c.key === form.cohortKey);
        if (!cohort) {
          setFormError("Please select a subject and cohort.");
          setSaving(false);
          return;
        }
        const res = await fetch("/api/faculty/scheduled-tests", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            programmeId: cohort.programmeId,
            subjectId: cohort.subjectId,
            academicYear: cohort.academicYear,
            semester: cohort.semester,
            division: cohort.division,
            batch: cohort.batch === "ALL" ? null : cohort.batch,
            title: form.title,
            examType: form.examType,
            startTime: startIso.toISOString(),
            endTime: endIso.toISOString(),
            room: form.room,
            maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
            instructions: form.instructions,
            isOnlineQuiz: form.isOnlineQuiz,
            questionCount: form.isOnlineQuiz ? Number(form.questionCount) : null,
            durationMinutes: form.isOnlineQuiz && form.durationMinutes ? Number(form.durationMinutes) : null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to schedule test (${res.status})`);
        setToast(data.message || "Test scheduled!");
      } else if (modalMode === "edit" && selectedTest) {
        const res = await fetch(`/api/faculty/scheduled-tests/${selectedTest.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: form.title,
            examType: form.examType,
            startTime: startIso.toISOString(),
            endTime: endIso.toISOString(),
            room: form.room,
            maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
            instructions: form.instructions,
            isOnlineQuiz: form.isOnlineQuiz,
            questionCount: form.isOnlineQuiz ? Number(form.questionCount) : null,
            durationMinutes: form.isOnlineQuiz && form.durationMinutes ? Number(form.durationMinutes) : null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to update test (${res.status})`);
        setToast(data.message || "Test rescheduled!");
      }
      setModalMode(null);
      setSelectedTest(null);
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to save scheduled test.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishQuiz(test) {
    if (!canPublishTests) return;
    setPublishing(true);
    setFormError("");
    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}/publish`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to publish quiz (${res.status})`);
      setToast(data.message || "Quiz published!");
      setSelectedTest((prev) =>
        prev ? { ...prev, quizStatus: "published", publishedAt: data.publishedAt } : null
      );
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to publish quiz.");
    } finally {
      setPublishing(false);
    }
  }

  async function handleStartQuiz(test) {
    if (!canAttemptTests) return;
    setStartingQuiz(true);
    setFormError("");
    try {
      const res = await fetch(`/api/student/scheduled-tests/${test.id}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Unable to start quiz (${res.status})`);
      setSelectedTest(null);
      setActiveQuizAttempt({ test, attemptData: data });
    } catch (err) {
      setFormError(err.message || "Unable to start quiz.");
    } finally {
      setStartingQuiz(false);
    }
  }

  async function handleCancelTest(test) {
    if (!canCreateTests) return;
    if (!window.confirm(`Cancel "${test.title}" for ${test.subjectCode}? Students will be notified.`)) {
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to cancel test (${res.status})`);
      setToast(data.message || "Test cancelled.");
      setSelectedTest(null);
      setModalMode(null);
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to cancel test.");
    } finally {
      setSaving(false);
    }
  }

  function renderEventContent(eventInfo) {
    const test = eventInfo.event.extendedProps?.test;
    const slot = eventInfo.event.extendedProps?.timetableSlot;
    const palette = eventInfo.event.extendedProps?.palette || EXAM_TYPE_COLORS.Other;
    const isListView = eventInfo.view?.type?.startsWith("list");

    if (isListView) {
      if (slot) {
        const cohort = slot.batch ? `Div ${slot.division} (${slot.batch})` : `Div ${slot.division}`;
        return (
          <div className="fc-list-custom-row">
            <div className="fc-list-custom-main">
              <strong>{slot.subjectCode}</strong>
              <span>{slot.subjectName}</span>
              <span className="fc-list-custom-meta">
                {cohort}
                {slot.room ? ` · ${slot.room}` : ""}
              </span>
            </div>
            <span className="fc-list-custom-badge class-badge">{slot.type}</span>
          </div>
        );
      }
      return (
        <div className="fc-list-custom-row">
          <div className="fc-list-custom-main">
            <strong>{test?.subjectCode}</strong>
            <span>{test?.title}</span>
            <span className="fc-list-custom-meta">
              Div {test?.division}
              {test?.batch ? ` (${test.batch})` : ""}
              {test?.room ? ` · ${test.room}` : ""}
            </span>
          </div>
          <span
            className="fc-list-custom-badge"
            style={{
              backgroundColor: palette.bg,
              color: palette.text,
              borderColor: palette.border,
            }}
          >
            {getTestExamMode(test)}
          </span>
        </div>
      );
    }

    const isMonthView = eventInfo.view?.type === "dayGridMonth";

    if (slot) {
      const cohort = slot.batch ? `Div ${slot.division} (${slot.batch})` : `Div ${slot.division}`;
      const compactTime = slot.startTime ? slot.startTime.replace(/^0/, "") : "";
      const tooltip = [
        `${slot.startTime}–${slot.endTime}`,
        slot.subjectCode,
        slot.type,
        cohort,
        slot.room ? `(${slot.room})` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      if (isMonthView) {
        return (
          <div
            className="fc-pill-event"
            title={tooltip}
            style={{ backgroundColor: palette.bg, color: palette.text }}
          >
            <span className="fc-pill-dot" style={{ backgroundColor: palette.dot }} />
            {compactTime && <span className="fc-pill-time">{compactTime}</span>}
            <span className="fc-pill-text">
              <strong>{slot.subjectCode}</strong>
              {slot.room ? ` · ${slot.room}` : ` · ${slot.type}`}
            </span>
          </div>
        );
      }

      return (
        <div
          className="fc-custom-event fc-custom-class"
          title={tooltip}
          style={{
            backgroundColor: palette.bg,
            color: palette.text,
          }}
        >
          <div className="fc-custom-top">
            <span className="fc-pill-dot" style={{ backgroundColor: palette.dot }} />
            {compactTime && <span className="fc-custom-time">{compactTime}</span>}
            <strong className="fc-custom-code">{slot.subjectCode}</strong>
            <span className="fc-custom-kind">{slot.type}</span>
          </div>
          <div className="fc-custom-title">
            {cohort}
            {slot.room ? ` · ${slot.room}` : ""}
          </div>
        </div>
      );
    }

    const startDate = eventInfo.event.start;
    const compactTestTime = startDate
      ? `${((startDate.getHours() + 11) % 12) + 1}:${pad2(startDate.getMinutes())}`
      : "";
    const tooltip = [
      eventInfo.timeText,
      test?.subjectCode,
      test?.title,
      test?.room ? `(${test.room})` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    if (isMonthView) {
      return (
        <div
          className="fc-pill-event"
          title={tooltip}
          style={{ backgroundColor: palette.bg, color: palette.text }}
        >
          <span className="fc-pill-dot" style={{ backgroundColor: palette.dot }} />
          {compactTestTime && <span className="fc-pill-time">{compactTestTime}</span>}
          <span className="fc-pill-text">
            <strong>{test?.subjectCode}</strong> · {test?.title}
          </span>
        </div>
      );
    }

    return (
      <div
        className="fc-custom-event fc-custom-test"
        title={tooltip}
        style={{
          backgroundColor: palette.bg,
          color: palette.text,
        }}
      >
        <div className="fc-custom-top">
          <span className="fc-pill-dot" style={{ backgroundColor: palette.dot }} />
          {compactTestTime && <span className="fc-custom-time">{compactTestTime}</span>}
          <strong className="fc-custom-code">{test?.subjectCode}</strong>
        </div>
        <div className="fc-custom-title">{test?.title}</div>
      </div>
    );
  }

  return (
    <div className="cal-page">
      <header className="cal-page-head">
        <div className="cal-page-head-inner">
          <div>
            <h1>Academic Calendar</h1>
            <p>
              {canCreateTests
                ? "Click any date or time slot to schedule a test, or drag events to reschedule."
                : "View your weekly class timetable, lab batches, and upcoming assessments."}
            </p>
          </div>
          {(canAccessQuestionBank || canCreateTests) && (
            <div className="cal-head-cta">
              {canAccessQuestionBank && (
                <button
                  type="button"
                  className="cal-btn outline"
                  onClick={() => setShowQuestionBank(true)}
                  disabled={facultySubjects.length === 0}
                >
                  Question Bank
                </button>
              )}
              {canCreateTests && (
                <button
                  type="button"
                  className="cal-btn primary"
                  onClick={() => openCreateModal()}
                  disabled={cohortOptions.length === 0}
                >
                  + Schedule Test
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="cal-chrome-band">
        <div className="cal-chrome-inner">
          <div className="cal-chrome-left">
            <div className="cal-nav-group" role="group" aria-label="Calendar navigation">
              <button
                type="button"
                className="cal-nav-btn"
                aria-label="Previous period"
                onClick={() => calendarRef.current?.getApi().prev()}
              >
                ‹
              </button>
              <button
                type="button"
                className="cal-nav-btn cal-today-btn"
                onClick={() => calendarRef.current?.getApi().today()}
              >
                Today
              </button>
              <button
                type="button"
                className="cal-nav-btn"
                aria-label="Next period"
                onClick={() => calendarRef.current?.getApi().next()}
              >
                ›
              </button>
            </div>

            <h2 className="cal-period-title">{calendarTitle || "Calendar"}</h2>

            <nav className="cal-view-tabs" aria-label="Calendar view switcher">
              {CALENDAR_VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={`cal-view-tab ${activeView === v.id ? "active" : ""}`}
                  aria-current={activeView === v.id ? "page" : undefined}
                  onClick={() => {
                    setActiveView(v.id);
                    calendarRef.current?.getApi().changeView(v.id);
                  }}
                >
                  {v.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="cal-chrome-filters">
            <select
              className="cal-filter-select"
              aria-label="Filter calendar items"
              value={eventCategoryFilter}
              onChange={(e) => {
                const nextCat = e.target.value;
                setEventCategoryFilter(nextCat);
                if (nextCat === "CLASSES" && (typeFilter === "ONLINE" || typeFilter === "OFFLINE")) {
                  setTypeFilter("ALL");
                } else if (nextCat === "TESTS" && (typeFilter === "THEORY" || typeFilter === "LAB")) {
                  setTypeFilter("ALL");
                }
              }}
            >
              <option value="ALL">All (Lectures &amp; Exams)</option>
              <option value="CLASSES">Lectures Only</option>
              <option value="TESTS">Exams Only</option>
            </select>

            <select
              className="cal-filter-select"
              aria-label="Filter by subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
            >
              <option value="ALL">All Subjects</option>
              {subjectFilterOptions.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>

            <select
              className="cal-filter-select"
              aria-label="Filter by exam or lecture type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="ALL">All Types</option>
              {eventCategoryFilter !== "CLASSES" && (
                <>
                  <option value="ONLINE">Online Exam</option>
                  <option value="OFFLINE">Offline Exam</option>
                </>
              )}
              {eventCategoryFilter !== "TESTS" && (
                <>
                  <option value="THEORY">Theory Lecture</option>
                  <option value="LAB">Lab Lecture</option>
                </>
              )}
            </select>
          </div>
        </div>
      </div>

      <div className="cal-body-wrap">
        {error && (
          <div className="cal-alert error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={loadData}>
              Retry
            </button>
          </div>
        )}
        {toast && (
          <div className="cal-alert success" role="status">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast("")}>
              ×
            </button>
          </div>
        )}

        <div className="cal-layout">
          <section className="cal-grid-pane cal-fc-wrap" aria-label="Academic test calendar">
            <FullCalendar
              ref={calendarRef}
              plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, monarchTheme]}
              initialView="dayGridMonth"
              headerToolbar={false}
              datesSet={(info) => {
                setActiveView(info.view.type);
                setCalendarTitle(info.view.title);
              }}
              height="calc(100vh - 235px)"
            fixedWeekCount={false}
            nowIndicator
            eventDisplay="block"
            dayMaxEvents={3}
            slotMinTime="07:00:00"
            slotMaxTime="21:00:00"
            allDaySlot={false}
            selectable={canCreateTests}
            selectMirror={canCreateTests}
            editable={canCreateTests}
            eventDurationEditable={canCreateTests}
            events={calendarEvents}
            eventContent={renderEventContent}
            eventDidMount={(arg) => {
              const el = arg.el;
              el.style.setProperty("--fc-event-color", "transparent", "important");
              el.style.setProperty("--fc-monarch-event", "transparent", "important");
              el.style.setProperty("background", "transparent", "important");
              el.style.setProperty("border", "0", "important");
              el.style.setProperty("padding", "0", "important");
              el.style.setProperty("box-shadow", "none", "important");
              el.classList.remove("fc-monarch-2rx", "fc-monarch-KUX");
              el.querySelectorAll(".fc-monarch-2rx, .fc-monarch-KUX").forEach((node) => {
                node.classList.remove("fc-monarch-2rx", "fc-monarch-KUX");
                node.style.setProperty("padding", "0", "important");
                node.style.setProperty("background", "transparent", "important");
                node.style.setProperty("border", "0", "important");
                node.style.setProperty("box-shadow", "none", "important");
              });
            }}
            dateClick={(arg) => {
              if (canCreateTests) openCreateModal(arg.date);
            }}
            select={(arg) => {
              if (canCreateTests) openCreateModal(arg.start, arg.end);
            }}
            eventClick={(arg) => {
              const slot = arg.event.extendedProps?.timetableSlot;
              if (slot) {
                setModalMode(null);
                setSelectedTest(null);
                setSelectedClass({
                  slot,
                  date: arg.event.start ? toDateInput(arg.event.start) : toDateInput(new Date()),
                });
                return;
              }
              const test = arg.event.extendedProps?.test;
              if (test) {
                setModalMode(null);
                setSelectedClass(null);
                setSelectedTest(test);
              }
            }}
            eventDrop={handleEventDropOrResize}
            eventResize={handleEventDropOrResize}
          />
        </section>

        <aside className="cal-sidebar" aria-label="Upcoming scheduled tests">
          <div className="cal-sidebar-head">
            <h2>Upcoming Tests</h2>
            <span className="cal-sidebar-count">{upcomingTests.length}</span>
          </div>
          {loading ? (
            <p className="cal-empty">Loading schedule...</p>
          ) : upcomingTests.length === 0 ? (
            <p className="cal-empty">No upcoming tests scheduled.</p>
          ) : (
            <div className="cal-upcoming-list">
              {upcomingTests.map((t) => {
                const s = new Date(t.startTime);
                const e = new Date(t.endTime);
                const mode = getTestExamMode(t);
                const pal = EXAM_TYPE_COLORS[mode] || EXAM_TYPE_COLORS.Offline;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="cal-upcoming-card"
                    onClick={() => {
                      setModalMode(null);
                      setSelectedTest(t);
                      calendarRef.current?.getApi().gotoDate(s);
                    }}
                  >
                    <div className="cal-up-top">
                      <span
                        className="cal-up-code"
                        style={{ background: pal.bg, color: pal.text, borderColor: pal.border }}
                      >
                        {t.subjectCode} · {mode}
                      </span>
                      <span className="cal-up-date">
                        {s.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                      </span>
                    </div>
                    <strong>{t.title}</strong>
                    <span className="cal-up-sub">{t.subjectName}</span>
                    <span className="cal-up-meta">
                      {toTimeInput(s)} – {toTimeInput(e)} · Div {t.division}
                      {t.batch ? ` (${t.batch})` : ""}
                      {t.room ? ` · ${t.room}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
        </div>
      </div>

      {/* Test Details Modal */}
      {/* Scheduled Class Detail Modal */}
      {selectedClass && (
        <div className="cal-modal-backdrop" onClick={() => setSelectedClass(null)}>
          <div
            className="cal-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Scheduled class details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cal-modal-head">
              <div>
                <span
                  className="cal-type-pill"
                  style={{
                    background: (CLASS_TYPE_COLORS[selectedClass.slot.type] || CLASS_TYPE_COLORS.Theory).bg,
                    color: (CLASS_TYPE_COLORS[selectedClass.slot.type] || CLASS_TYPE_COLORS.Theory).text,
                    borderColor: (CLASS_TYPE_COLORS[selectedClass.slot.type] || CLASS_TYPE_COLORS.Theory).border,
                  }}
                >
                  {selectedClass.slot.type} Class
                </span>
                <h2>
                  {selectedClass.slot.subjectCode} · {selectedClass.slot.subjectName}
                </h2>
              </div>
              <button
                type="button"
                className="cal-modal-close"
                aria-label="Close"
                onClick={() => setSelectedClass(null)}
              >
                ×
              </button>
            </div>
            <div className="cal-detail-grid">
              <div>
                <small>Date</small>
                <strong>{selectedClass.date}</strong>
              </div>
              <div>
                <small>Time</small>
                <strong>
                  {selectedClass.slot.startTime} – {selectedClass.slot.endTime}
                </strong>
              </div>
              <div>
                <small>Cohort</small>
                <strong>
                  {selectedClass.slot.programmeCode ? `${selectedClass.slot.programmeCode} · ` : ""}
                  Sem {selectedClass.slot.semester} · Div {selectedClass.slot.division}
                  {selectedClass.slot.batch ? ` (Batch ${selectedClass.slot.batch})` : ""}
                </strong>
              </div>
              <div>
                <small>Room</small>
                <strong>{selectedClass.slot.room || "TBA"}</strong>
              </div>
              {selectedClass.slot.teacherName && (
                <div>
                  <small>Faculty</small>
                  <strong>{selectedClass.slot.teacherName}</strong>
                </div>
              )}
            </div>
            <div className="cal-modal-actions">
              <button type="button" className="cal-btn" onClick={() => setSelectedClass(null)}>
                Close
              </button>
              {canMarkAttendance && onOpenAttendance && (
                <button
                  type="button"
                  className="cal-btn primary"
                  onClick={() => {
                    const { slot, date } = selectedClass;
                    setSelectedClass(null);
                    onOpenAttendance({
                      programmeId: slot.programmeId,
                      allocationId: slot.allocationId,
                      date,
                      startTime: slot.startTime,
                      endTime: slot.endTime,
                      type: slot.type,
                    });
                  }}
                >
                  Mark Attendance →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {selectedTest && !modalMode && (
        <div className="cal-modal-backdrop" onClick={() => setSelectedTest(null)}>
          <div
            className="cal-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Scheduled test details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cal-modal-head">
              <div>
                <span className="cal-up-code">
                  {selectedTest.subjectCode} · {getTestExamMode(selectedTest)}
                </span>
                {selectedTest.isOnlineQuiz && (
                  <span
                    className={`quiz-badge ${
                      selectedTest.quizStatus === "published" ? "success" : "warn"
                    }`}
                    style={{ marginLeft: 8 }}
                  >
                    {selectedTest.quizStatus === "published" ? "Published" : "Scheduled"}
                  </span>
                )}
                <h2>{selectedTest.title}</h2>
              </div>
              <button type="button" className="cal-modal-close" onClick={() => setSelectedTest(null)}>
                ×
              </button>
            </div>
            <div className="cal-detail-grid">
              <div>
                <small>Subject</small>
                <strong>{selectedTest.subjectName}</strong>
              </div>
              <div>
                <small>Cohort</small>
                <strong>
                  {selectedTest.programmeCode} · Div {selectedTest.division}
                  {selectedTest.batch ? ` (${selectedTest.batch})` : ""}
                </strong>
              </div>
              <div>
                <small>Date</small>
                <strong>
                  {new Date(selectedTest.startTime).toLocaleDateString("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </strong>
              </div>
              <div>
                <small>Time</small>
                <strong>
                  {toTimeInput(new Date(selectedTest.startTime))} –{" "}
                  {toTimeInput(new Date(selectedTest.endTime))}
                </strong>
              </div>
              {selectedTest.room && (
                <div>
                  <small>Room / Lab</small>
                  <strong>{selectedTest.room}</strong>
                </div>
              )}
              {selectedTest.maxMarks !== null && (
                <div>
                  <small>Max Marks</small>
                  <strong>{selectedTest.maxMarks}</strong>
                </div>
              )}
              {!isFaculty && selectedTest.teacherName && (
                <div>
                  <small>Scheduled By</small>
                  <strong>{selectedTest.teacherName}</strong>
                </div>
              )}
            </div>
            {selectedTest.instructions && (
              <div className="cal-instructions">
                <small>Instructions</small>
                <p>{selectedTest.instructions}</p>
              </div>
            )}
            {selectedTest.isOnlineQuiz && (
              <div className="cal-instructions">
                <small>Online Proctored Quiz</small>
                <p>
                  {selectedTest.questionCount || 0} random MCQ(s)
                  {selectedTest.durationMinutes ? ` · ${selectedTest.durationMinutes} min limit` : ""}
                  {" · "}Tab/window switching auto-submits immediately.
                </p>
              </div>
            )}
            {formError && <div className="cal-alert error">{formError}</div>}
            {isFaculty ? (
              (canCreateTests ||
                (selectedTest.isOnlineQuiz &&
                  (canViewTestResults ||
                    (canPublishTests && selectedTest.quizStatus !== "published")))) && (
                <div className="cal-modal-actions">
                  {canCreateTests && (
                    <>
                      <button
                        type="button"
                        className="cal-btn danger"
                        disabled={saving || publishing}
                        onClick={() => handleCancelTest(selectedTest)}
                      >
                        Cancel Test
                      </button>
                      <button
                        type="button"
                        className="cal-btn"
                        onClick={() => openEditModal(selectedTest)}
                      >
                        Reschedule / Edit
                      </button>
                    </>
                  )}
                  {selectedTest.isOnlineQuiz && (
                    <>
                      {canViewTestResults && (
                        <button
                          type="button"
                          className="cal-btn"
                          onClick={() => {
                            const t = selectedTest;
                            setSelectedTest(null);
                            setResultsTest(t);
                          }}
                        >
                          Results &amp; Attendance
                        </button>
                      )}
                      {canPublishTests && selectedTest.quizStatus !== "published" && (
                        <button
                          type="button"
                          className="cal-btn primary"
                          disabled={publishing}
                          onClick={() => handlePublishQuiz(selectedTest)}
                        >
                          {publishing ? "Publishing..." : "Publish Quiz"}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            ) : (
              selectedTest.isOnlineQuiz &&
              (() => {
                const studentQuizAction =
                  nowMs >= new Date(selectedTest.endTime).getTime() ? (
                    canViewTestResults ? (
                      <button
                        type="button"
                        className="cal-btn primary"
                        onClick={() => {
                          const t = selectedTest;
                          setSelectedTest(null);
                          setResultsTest(t);
                        }}
                      >
                        View Result &amp; Review
                      </button>
                    ) : null
                  ) : selectedTest.attemptSummary &&
                    selectedTest.attemptSummary.status !== "in_progress" ? (
                    <span className="quiz-badge success">
                      {selectedTest.attemptSummary.status === "auto_submitted"
                        ? "Auto-Submitted (Results after end time)"
                        : "Submitted (Results after end time)"}
                    </span>
                  ) : selectedTest.quizStatus === "published" &&
                    nowMs >= new Date(selectedTest.startTime).getTime() ? (
                    canAttemptTests ? (
                      <button
                        type="button"
                        className="cal-btn primary"
                        disabled={startingQuiz}
                        onClick={() => handleStartQuiz(selectedTest)}
                      >
                        {startingQuiz
                          ? "Starting..."
                          : selectedTest.attemptSummary?.status === "in_progress"
                            ? "Resume Quiz"
                            : "Start Quiz (Fullscreen)"}
                      </button>
                    ) : null
                  ) : (
                    <span className="quiz-badge warn">
                      {selectedTest.quizStatus === "published"
                        ? "Opens at scheduled start time"
                        : "Waiting for teacher to publish"}
                    </span>
                  );
                return studentQuizAction ? (
                  <div className="cal-modal-actions">{studentQuizAction}</div>
                ) : null;
              })()
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Test Modal */}
      {canCreateTests && modalMode && (
        <div className="cal-modal-backdrop" onClick={() => setModalMode(null)}>
          <form
            className="cal-modal cal-modal-schedule"
            role="dialog"
            aria-modal="true"
            aria-label={modalMode === "create" ? "Schedule test" : "Edit scheduled test"}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
          >
            <div className="cal-modal-head">
              <div>
                <h2>{modalMode === "create" ? "Schedule Test" : "Reschedule / Edit Test"}</h2>
                <p className="cal-modal-sub">
                  {modalMode === "create"
                    ? "Create an exam or online proctored quiz and notify the cohort."
                    : "Update the schedule — students receive real-time updates."}
                </p>
              </div>
              <button
                type="button"
                className="cal-modal-close"
                aria-label="Close modal"
                onClick={() => setModalMode(null)}
              >
                ×
              </button>
            </div>
            <div className="cal-form-grid">
              {modalMode === "create" && (
                <label className="full">
                  Subject &amp; Cohort
                  <select
                    value={form.cohortKey}
                    onChange={(e) => setForm((f) => ({ ...f, cohortKey: e.target.value }))}
                    required
                  >
                    {cohortOptions.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Test Title
                <input
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Unit Test 1"
                  required
                />
              </label>
              <label>
                Exam Type
                <select
                  value={form.examType}
                  disabled={modalMode === "edit"}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setForm((f) => ({
                      ...f,
                      examType: nextType,
                      isOnlineQuiz: nextType === "Online",
                    }));
                  }}
                >
                  {EXAM_TYPES.map((et) => (
                    <option key={et} value={et}>
                      {et}
                    </option>
                  ))}
                </select>
              </label>
              {modalMode === "create" && form.isOnlineQuiz && (
                <div className="full cal-quiz-config-box">
                  <label>
                    Number of Questions (N)
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={form.questionCount}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, questionCount: e.target.value }))
                      }
                      required
                    />
                  </label>
                </div>
              )}
              <label>
                Date
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  required
                />
              </label>
              <div className="cal-time-pair">
                <label>
                  Start Time
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                    required
                  />
                  {(() => {
                    const s = new Date(`${form.date}T${form.startTime}:00`);
                    const mins = Number(form.durationMinutes);
                    if (Number.isNaN(s.getTime()) || !Number.isFinite(mins) || mins < 1) return null;
                    const endPreview = new Date(s.getTime() + mins * 60 * 1000);
                    return (
                      <span className="cal-end-preview">
                        Ends at <strong>{toTimeInput(endPreview)}</strong>
                      </span>
                    );
                  })()}
                </label>
                <label>
                  Duration (minutes)
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={form.durationMinutes}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, durationMinutes: e.target.value }))
                    }
                    required
                  />
                </label>
              </div>
              <label>
                Room / Lab (optional)
                <input
                  value={form.room}
                  onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))}
                  placeholder="e.g. Room 402"
                />
              </label>
              <label>
                Max Marks (optional)
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={form.maxMarks}
                  onChange={(e) => setForm((f) => ({ ...f, maxMarks: e.target.value }))}
                  placeholder={form.isOnlineQuiz ? "Auto from questions" : "e.g. 20"}
                />
              </label>
              <label className="full">
                Instructions / Syllabus (optional)
                <textarea
                  rows={2}
                  value={form.instructions}
                  onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                  placeholder="Chapters 1–3, bring calculator..."
                />
              </label>
            </div>
            {formError && <div className="cal-alert error">{formError}</div>}
            <div className="cal-modal-actions">
              <button
                type="button"
                className="cal-btn"
                onClick={() => setModalMode(null)}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" className="cal-btn primary" disabled={saving}>
                {saving ? "Saving..." : modalMode === "create" ? "Schedule & Notify" : "Save & Notify"}
              </button>
            </div>
          </form>
        </div>
      )}

      {canAccessQuestionBank && showQuestionBank && (
        <QuestionBankModal
          token={token}
          subjects={facultySubjects}
          initialSubjectId={facultySubjects[0]?.subjectId}
          onClose={() => setShowQuestionBank(false)}
          onScheduleQuiz={
            canCreateTests
              ? (subjectId) => {
                  const matchingCohort = cohortOptions.find((c) => c.subjectId === subjectId);
                  setShowQuestionBank(false);
                  openCreateModal(null, null, {
                    cohortKey: matchingCohort?.key || cohortOptions[0]?.key || "",
                    title: "Quiz 1",
                    examType: "Quiz",
                    isOnlineQuiz: true,
                  });
                }
              : undefined
          }
        />
      )}

      {resultsTest && canViewTestResults && (
        <QuizResultsModal
          test={resultsTest}
          isFaculty={isFaculty}
          token={token}
          onClose={() => setResultsTest(null)}
        />
      )}

      {activeQuizAttempt && canAttemptTests && (
        <QuizPlayerModal
          test={activeQuizAttempt.test}
          attemptData={activeQuizAttempt.attemptData}
          token={token}
          onFinished={() => {
            setActiveQuizAttempt(null);
            loadData();
          }}
        />
      )}
    </div>
  );
}

export default CalendarPage;
