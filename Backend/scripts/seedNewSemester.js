const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const mongoose = require("mongoose");
const {
  Programme,
  Subject,
  User,
  StudentAcademicRecord,
  SubjectOffering,
  SubjectAllocation,
  StudentEnrollment,
  TimetableSlot,
  AttendanceSession,
  Ica,
} = require("../models");

function getSemesterDates(academicYear, semester) {
  const startYear = Number(String(academicYear || "2026-27").split("-")[0]) || 2026;
  const isEven = semester % 2 === 0;
  if (isEven) {
    return {
      semesterStartDate: new Date(`${startYear + 1}-01-05T00:00:00Z`),
      semesterEndDate: new Date(`${startYear + 1}-05-30T18:29:59Z`),
      sampleBaseMs: new Date(`${startYear + 1}-01-12T03:30:00Z`).getTime(),
    };
  }
  return {
    semesterStartDate: new Date(`${startYear}-07-01T00:00:00Z`),
    semesterEndDate: new Date(`${startYear}-12-24T18:29:59Z`),
    sampleBaseMs: new Date(`${startYear}-07-06T03:30:00Z`).getTime(),
  };
}

async function seedNewSemester() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  console.log("Connected to SVKM MongoDB");

  const [programmes, subjects, allFaculty] = await Promise.all([
    Programme.find({ isDeleted: { $ne: true } }).lean(),
    Subject.find({ isDeleted: { $ne: true } }).sort({ subjectCode: 1 }).lean(),
    User.find({ role: "faculty", isActive: true, isDeleted: { $ne: true } }).lean(),
  ]);

  if (!subjects.length || !allFaculty.length) {
    console.log("No active subjects or faculty found; nothing to seed.");
    await mongoose.disconnect();
    return;
  }

  const stats = {
    offerings: 0,
    allocations: 0,
    enrollments: 0,
    timetableSlots: 0,
    attendanceSessions: 0,
    ica: 0,
  };

  for (const prog of programmes) {
    const academicYear = prog.currentAcademicYear || "2026-27";
    const activeSemesters =
      Array.isArray(prog.activeSemesters) && prog.activeSemesters.length
        ? prog.activeSemesters
        : [1, 3, 5];

    const progFaculty = allFaculty.filter(
      (f) => f.programmeId && String(f.programmeId) === String(prog._id)
    );
    const facultyPool = progFaculty.length ? progFaculty : allFaculty;
    const chosenSubjects = subjects.slice(0, 4);

    for (const semester of activeSemesters) {
      const existingOfferingCount = await SubjectOffering.countDocuments({
        programmeId: prog._id,
        academicYear,
        semester,
        isDeleted: { $ne: true },
      });
      if (existingOfferingCount > 0) continue;

      const { semesterStartDate, semesterEndDate, sampleBaseMs } = getSemesterDates(
        academicYear,
        semester
      );

      // 1. Offerings
      const offeringDocs = chosenSubjects.map((sub) => ({
        subjectId: sub._id,
        programmeId: prog._id,
        academicYear,
        semester,
        semesterStartDate,
        semesterEndDate,
        isActive: true,
      }));
      await SubjectOffering.insertMany(offeringDocs);
      stats.offerings += offeringDocs.length;

      // 2. Active students for this programme + semester
      const records = await StudentAcademicRecord.find({
        programmeId: prog._id,
        semester,
        status: "ACTIVE",
        isDeleted: { $ne: true },
      }).lean();

      const divisions = records.length
        ? Array.from(new Set(records.map((r) => r.division || "A")))
        : ["A"];

      // 3. Allocations
      const allocDocs = [];
      for (let sIdx = 0; sIdx < chosenSubjects.length; sIdx += 1) {
        const sub = chosenSubjects[sIdx];
        for (let dIdx = 0; dIdx < divisions.length; dIdx += 1) {
          const div = divisions[dIdx];
          const teacher = facultyPool[(sIdx + dIdx) % facultyPool.length];
          allocDocs.push({
            programmeId: prog._id,
            teacherId: teacher._id,
            subjectId: sub._id,
            academicYear,
            semester,
            division: div,
            batch: null,
            type: "Theory",
          });
          if (sub.hasLab) {
            const batches = Array.from(
              new Set(
                records
                  .filter((r) => (r.division || "A") === div && r.batch)
                  .map((r) => r.batch)
              )
            );
            for (const b of batches.length ? batches : [`${div}1`]) {
              allocDocs.push({
                programmeId: prog._id,
                teacherId: teacher._id,
                subjectId: sub._id,
                academicYear,
                semester,
                division: div,
                batch: b,
                type: "Lab",
              });
            }
          }
        }
      }
      const createdAllocs = await SubjectAllocation.insertMany(allocDocs);
      stats.allocations += createdAllocs.length;

      // 4. Student Enrollments
      if (records.length) {
        const enrollDocs = [];
        for (const rec of records) {
          for (const sub of chosenSubjects) {
            enrollDocs.push({
              studentId: rec.studentId,
              subjectId: sub._id,
              programmeId: prog._id,
              academicYear,
              semester,
              division: rec.division || "A",
              batch: sub.hasLab ? rec.batch || `${rec.division || "A"}1` : null,
              enrollmentType: sub.isElective ? "ELECTIVE" : "REGULAR",
            });
          }
        }
        await StudentEnrollment.insertMany(enrollDocs, { ordered: false }).catch(() => {});
        stats.enrollments += enrollDocs.length;
      }

      // 5. Timetable Slots (1 slot per theory allocation up to 5 per division)
      const slotTimes = [
        [1, "09:00", "10:00"],
        [2, "10:00", "11:00"],
        [3, "11:00", "12:00"],
        [4, "13:15", "14:15"],
        [5, "14:15", "15:15"],
      ];
      const slotDocs = [];
      const divSlotIndex = {};
      for (const al of createdAllocs) {
        if (al.type !== "Theory") continue;
        const idx = divSlotIndex[al.division] || 0;
        if (idx >= slotTimes.length) continue;
        divSlotIndex[al.division] = idx + 1;
        const [dayOfWeek, startTime, endTime] = slotTimes[idx];
        slotDocs.push({
          programmeId: al.programmeId,
          academicYear: al.academicYear,
          semester: al.semester,
          division: al.division,
          batch: al.batch,
          type: al.type,
          subjectId: al.subjectId,
          teacherId: al.teacherId,
          allocationId: al._id,
          dayOfWeek,
          startTime,
          endTime,
          room: `CR-${semester}0${idx + 1}`,
        });
      }
      if (slotDocs.length) {
        await TimetableSlot.insertMany(slotDocs);
        stats.timetableSlots += slotDocs.length;
      }

      // 6. Attendance Sessions (3 lectures per allocation)
      const oneDayMs = 24 * 60 * 60 * 1000;
      const sessionDocs = [];
      for (let aIdx = 0; aIdx < createdAllocs.length; aIdx += 1) {
        const al = createdAllocs[aIdx];
        const roster = records.filter(
          (r) =>
            (r.division || "A") === al.division &&
            (!al.batch || r.batch === al.batch)
        );
        if (!roster.length) continue;
        const hours = al.type === "Lab" ? 2 : 1;
        for (let lec = 0; lec < 3; lec += 1) {
          const startTime = new Date(
            sampleBaseMs + (lec * 7 + (aIdx % 5)) * oneDayMs + (aIdx % 6) * 30 * 60 * 1000
          );
          const endTime = new Date(startTime.getTime() + hours * 60 * 60 * 1000);
          sessionDocs.push({
            subjectId: al.subjectId,
            teacherId: al.teacherId,
            markedBy: al.teacherId,
            programmeId: al.programmeId,
            academicYear,
            semester,
            division: al.division,
            batch: al.batch,
            type: al.type,
            hours,
            isExtra: false,
            startTime,
            endTime,
            records: roster.map((r, rIdx) => ({
              studentId: r.studentId,
              isPresent: (rIdx + lec) % 5 !== 0,
            })),
          });
        }
      }
      if (sessionDocs.length) {
        await AttendanceSession.insertMany(sessionDocs);
        stats.attendanceSessions += sessionDocs.length;
      }

      // 7. ICA Marks (Test1 for first Theory allocation's students)
      const firstTheory = createdAllocs.find((a) => a.type === "Theory");
      if (firstTheory && records.length) {
        const roster = records.filter((r) => (r.division || "A") === firstTheory.division);
        const icaDocs = roster.map((r, idx) => ({
          studentId: r.studentId,
          subjectId: firstTheory.subjectId,
          programmeId: prog._id,
          teacherId: firstTheory.teacherId,
          examType: "Test1",
          academicYear,
          semester,
          maxMarks: 20,
          marksAwarded: idx % 7 === 0 ? null : 13 + (idx % 7),
          status: idx % 7 === 0 ? "ABSENT" : "PRESENT",
          lastModifiedBy: firstTheory.teacherId,
        }));
        if (icaDocs.length) {
          await Ica.insertMany(icaDocs);
          stats.ica += icaDocs.length;
        }
      }
    }
  }

  console.log("New semester dummy data seeded:", stats);
  await mongoose.disconnect();
}

seedNewSemester().catch((err) => {
  console.error("Failed to seed new semester:", err);
  process.exit(1);
});
