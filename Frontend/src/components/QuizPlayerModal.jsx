import { useCallback, useEffect, useRef, useState } from "react";

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const VIOLATION_LABELS = {
  tab_switch: "Switched browser tab",
  window_blur: "Switched window or opened another app",
  fullscreen_exit: "Exited fullscreen mode",
  time_expired: "Quiz time expired",
};

function QuizPlayerModal({ test, attemptData, token, onFinished }) {
  const [answers, setAnswers] = useState(() => {
    const map = {};
    for (const a of attemptData.savedAnswers || []) {
      map[a.questionId] = a.selectedOptionIndex;
    }
    return map;
  });
  const [remainingMs, setRemainingMs] = useState(() =>
    Math.max(0, new Date(attemptData.expiresAt).getTime() - Date.now())
  );
  const [submitting, setSubmitting] = useState(false);
  const [resultScreen, setResultScreen] = useState(null);
  const [error, setError] = useState("");

  const submittedRef = useRef(false);
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  const submitQuiz = useCallback(
    async ({ autoSubmitted = false, violationReason = null } = {}) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setError("");

      const payloadAnswers = (attemptData.questions || []).map((q) => ({
        questionId: q.questionId,
        selectedOptionIndex:
          answersRef.current[q.questionId] !== undefined
            ? answersRef.current[q.questionId]
            : null,
      }));

      try {
        const res = await fetch(`/api/student/scheduled-tests/${test.id}/submit`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            answers: payloadAnswers,
            autoSubmitted,
            violationReason,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "Failed to submit quiz");
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
        setResultScreen({
          status: data.status,
          violationReason: data.violationReason,
          message: data.message,
        });
      } catch (err) {
        submittedRef.current = false;
        setError(err.message || "Submission failed. Please try again.");
      } finally {
        setSubmitting(false);
      }
    },
    [attemptData.questions, test.id, token]
  );

  // Request fullscreen on mount
  useEffect(() => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  // Countdown timer
  useEffect(() => {
    if (resultScreen) return undefined;
    const endMs = new Date(attemptData.expiresAt).getTime();
    const timer = setInterval(() => {
      const left = Math.max(0, endMs - Date.now());
      setRemainingMs(left);
      if (left <= 0) {
        clearInterval(timer);
        submitQuiz({ autoSubmitted: true, violationReason: "time_expired" });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [attemptData.expiresAt, resultScreen, submitQuiz]);

  // Anti-cheat: immediate auto-submit on tab switch, window blur, or fullscreen exit
  useEffect(() => {
    if (resultScreen) return undefined;
    let armed = false;
    const armTimer = setTimeout(() => {
      armed = true;
    }, 800);

    function onVisibilityChange() {
      if (armed && document.hidden) {
        submitQuiz({ autoSubmitted: true, violationReason: "tab_switch" });
      }
    }
    function onWindowBlur() {
      if (armed) {
        submitQuiz({ autoSubmitted: true, violationReason: "window_blur" });
      }
    }
    function onFullscreenChange() {
      if (armed && !document.fullscreenElement) {
        submitQuiz({ autoSubmitted: true, violationReason: "fullscreen_exit" });
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("fullscreenchange", onFullscreenChange);

    return () => {
      clearTimeout(armTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [resultScreen, submitQuiz]);

  if (resultScreen) {
    const isAuto = resultScreen.status === "auto_submitted";
    return (
      <div className="quiz-overlay">
        <div className="quiz-done-card">
          <span className={`quiz-badge ${isAuto ? "danger" : "success"}`}>
            {isAuto ? "Auto-Submitted" : "Submitted"}
          </span>
          <h2>{test.title}</h2>
          <p>{resultScreen.message}</p>
          {resultScreen.violationReason && (
            <div className="cal-alert error">
              Reason: {VIOLATION_LABELS[resultScreen.violationReason] || resultScreen.violationReason}
            </div>
          )}
          <p className="cal-modal-sub">
            Your score and attendance status will be visible on the Academic Calendar after{" "}
            {new Date(test.endTime).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
            })}
            .
          </p>
          <button type="button" className="cal-btn primary" onClick={onFinished}>
            Back to Calendar
          </button>
        </div>
      </div>
    );
  }

  const questions = attemptData.questions || [];
  const answeredCount = questions.filter(
    (q) => answers[q.questionId] !== undefined && answers[q.questionId] !== null
  ).length;

  return (
    <div className="quiz-overlay">
      <header className="quiz-topbar">
        <div>
          <strong>
            {test.subjectCode} · {test.title}
          </strong>
          <span className="quiz-proctor-note">
            Proctored Mode: Switching tabs, apps, or exiting fullscreen will auto-submit immediately.
          </span>
        </div>
        <div className="quiz-topbar-right">
          <span className="quiz-progress">
            {answeredCount}/{questions.length} answered
          </span>
          <span className={`quiz-timer ${remainingMs < 60000 ? "low" : ""}`}>
            {formatCountdown(remainingMs)}
          </span>
          <button
            type="button"
            className="cal-btn primary"
            disabled={submitting}
            onClick={() => submitQuiz({ autoSubmitted: false })}
          >
            {submitting ? "Submitting..." : "Submit Quiz"}
          </button>
        </div>
      </header>

      {error && <div className="cal-alert error">{error}</div>}

      <div className="quiz-questions-wrap">
        {questions.map((q, idx) => (
          <div key={q.questionId} className="quiz-q-card">
            <div className="quiz-q-head">
              <strong>
                Q{idx + 1}. {q.questionText}
              </strong>
              <span className="quiz-q-marks">{q.marks} mark(s)</span>
            </div>
            <div className="quiz-options">
              {q.options.map((opt, oIdx) => {
                const selected = answers[q.questionId] === oIdx;
                return (
                  <label
                    key={oIdx}
                    className={`quiz-option ${selected ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name={`q-${q.questionId}`}
                      checked={selected}
                      onChange={() =>
                        setAnswers((prev) => ({ ...prev, [q.questionId]: oIdx }))
                      }
                    />
                    <span>{opt}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default QuizPlayerModal;
