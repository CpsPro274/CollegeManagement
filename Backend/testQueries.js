const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const {
  User,
  StudentAcademicRecord,
  Programme,
  Subject,
  SubjectOffering,
  SubjectAllocation,
  StudentEnrollment,
  Ica,
  AttendanceSession,
} = require("./models");

async function expectFailure(label, fn) {
  try {
    const created = await fn();
    if (created && created._id && typeof created.constructor?.deleteOne === "function") {
      await created.constructor.deleteOne({ _id: created._id }).catch(() => {});
    }
    console.log(`FAIL — ${label}: expected an error, but operation succeeded (cleaned up)!`);
  } catch (err) {
    const reason = err.code === 11000 ? "Duplicate key (11000)" : err.message;
    console.log(`PASS — ${label}: ${reason}`);
  }
}

async function runTests() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  console.log("Connected to SVKM MongoDB\n");

  const academicYear = "2026-27";
  const programme = await Programme.findOne({ programmeCode: "BTECH_CS" });
  const hod = await User.findOne({ sapId: "50001230001", role: "faculty" });
  const prof = await User.findOne({ sapId: "50001230002", role: "faculty" });
  const rohan = await User.findOne({ sapId: "60004220001", role: "student" });
  const dsSubject = await Subject.findOne({ subjectCode: "CS301", syllabusYear: "2026" });
  const cloudSubject = await Subject.findOne({ subjectCode: "CS302", syllabusYear: "2023" });

  // 1. Active offerings for BTECH_CS Sem 3 in 2026-27
  const activeOfferings = await SubjectOffering.find({
    programmeId: programme._id,
    academicYear,
    semester: 3,
    isActive: true,
  }).populate("subjectId", "subjectCode syllabusYear name credits isElective");
  console.log("1. Active BTECH_CS Sem 3 Offerings (2026-27):");
  console.table(
    activeOfferings.map((o) => ({
      code: o.subjectId.subjectCode,
      syllabus: o.subjectId.syllabusYear,
      name: o.subjectId.name,
      credits: o.subjectId.credits,
      elective: o.subjectId.isElective,
    }))
  );

  // 2. Teacher's allocated classes
  const allocations = await SubjectAllocation.find({
    teacherId: prof._id,
    academicYear,
  })
    .populate("subjectId", "subjectCode name")
    .populate("programmeId", "programmeCode");
  console.log(`\n2. Allocations for ${prof.name} (${academicYear}):`);
  console.table(
    allocations.map((a) => ({
      programme: a.programmeId.programmeCode,
      subject: a.subjectId.subjectCode,
      semester: a.semester,
      division: a.division,
      batch: a.batch || "ALL",
      type: a.type,
    }))
  );

  // 3a. Lab roster for CS301 Batch A1
  const labRoster = await StudentEnrollment.find({
    subjectId: dsSubject._id,
    academicYear,
    division: "A",
    batch: "A1",
  }).populate("studentId", "sapId name");
  console.log("\n3a. CS301 Lab Batch A1 Roster:");
  console.table(
    labRoster.map((e) => ({
      sapId: e.studentId.sapId,
      name: e.studentId.name,
      type: e.enrollmentType,
    }))
  );

  // 3b. Elective roster for CS302
  const electiveRoster = await StudentEnrollment.find({
    subjectId: cloudSubject._id,
    academicYear,
    division: "A",
  }).populate("studentId", "sapId name");
  console.log("\n3b. CS302 Elective Roster:");
  console.table(
    electiveRoster.map((e) => ({
      sapId: e.studentId.sapId,
      name: e.studentId.name,
      type: e.enrollmentType,
    }))
  );

  // 4. Student attendance % split by Theory vs Lab (hour-weighted)
  const attendanceStats = await AttendanceSession.aggregate([
    {
      $match: {
        "records.studentId": rohan._id,
        academicYear,
        subjectId: dsSubject._id,
        semester: 3,
      },
    },
    { $unwind: "$records" },
    { $match: { "records.studentId": rohan._id } },
    {
      $group: {
        _id: "$type",
        totalHours: { $sum: "$hours" },
        presentHours: { $sum: { $cond: ["$records.isPresent", "$hours", 0] } },
      },
    },
    {
      $project: {
        type: "$_id",
        _id: 0,
        totalHours: 1,
        presentHours: 1,
        percentage: {
          $round: [
            { $multiply: [{ $divide: ["$presentHours", "$totalHours"] }, 100] },
            2,
          ],
        },
      },
    },
  ]);
  console.log(`\n4. ${rohan.name}'s CS301 Attendance:`);
  console.table(attendanceStats);

  // 5. ICA Marks for CS301 (all students)
  const icaMarks = await Ica.find({
    subjectId: dsSubject._id,
    examType: "Test1",
    academicYear,
  })
    .populate("studentId", "sapId name")
    .sort({ "studentId.sapId": 1 });
  console.log("\n5. CS301 Test1 ICA Marks:");
  console.table(
    icaMarks.map((m) => ({
      sapId: m.studentId.sapId,
      name: m.studentId.name,
      status: m.status,
      marks: m.marksAwarded === null ? "AB" : `${m.marksAwarded}/${m.maxMarks}`,
    }))
  );

  // 6. Substitute teacher sessions (markedBy != teacherId)
  const substituteSessions = await AttendanceSession.find({
    academicYear,
    $expr: { $ne: ["$teacherId", "$markedBy"] },
  })
    .populate("subjectId", "subjectCode")
    .populate("teacherId", "name")
    .populate("markedBy", "name");
  console.log("\n6. Substitute Teacher Sessions:");
  console.table(
    substituteSessions.map((s) => ({
      subject: s.subjectId.subjectCode,
      type: s.type,
      allocatedTeacher: s.teacherId.name,
      markedBy: s.markedBy.name,
      startTimeUTC: s.startTime.toISOString(),
    }))
  );

  // 7. Defaulter list: students below 75% overall attendance in CS301 (hour-weighted)
  const defaulters = await AttendanceSession.aggregate([
    { $match: { academicYear, subjectId: dsSubject._id, semester: 3 } },
    { $unwind: "$records" },
    {
      $group: {
        _id: "$records.studentId",
        totalHours: { $sum: "$hours" },
        presentHours: { $sum: { $cond: ["$records.isPresent", "$hours", 0] } },
      },
    },
    {
      $project: {
        totalHours: 1,
        presentHours: 1,
        percentage: {
          $round: [
            { $multiply: [{ $divide: ["$presentHours", "$totalHours"] }, 100] },
            2,
          ],
        },
      },
    },
    { $match: { percentage: { $lt: 75 } } },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "student",
      },
    },
    { $unwind: "$student" },
    {
      $project: {
        _id: 0,
        sapId: "$student.sapId",
        name: "$student.name",
        totalHours: 1,
        presentHours: 1,
        percentage: 1,
      },
    },
  ]);
  console.log("\n7. CS301 Defaulters (< 75% overall):");
  console.table(defaulters);

  // 8. HOD Dashboard: programme owned by HOD + active student count + faculty list
  const hodProgramme = await Programme.findOne({ hodId: hod._id });
  const [activeStudentsCount, deptFaculty] = await Promise.all([
    StudentAcademicRecord.countDocuments({
      programmeId: hodProgramme._id,
      academicYear,
      status: "ACTIVE",
    }),
    User.find({ programmeId: hodProgramme._id, role: "faculty" }).select(
      "sapId name designation"
    ),
  ]);
  console.log(`\n8. HOD Dashboard (${hod.name} — ${hodProgramme.programmeCode}):`);
  console.log(`Active Students (${academicYear}): ${activeStudentsCount}`);
  console.table(
    deptFaculty.map((f) => ({
      sapId: f.sapId,
      name: f.name,
      designation: f.designation,
    }))
  );

  // 9. Student Dashboard: current class + enrolled subjects + ICA scores
  const [academicRecord, enrollments, studentIca] = await Promise.all([
    StudentAcademicRecord.findOne({ studentId: rohan._id, academicYear, semester: 3 }),
    StudentEnrollment.find({ studentId: rohan._id, academicYear }).populate(
      "subjectId",
      "subjectCode name credits isElective"
    ),
    Ica.find({ studentId: rohan._id, academicYear }).populate(
      "subjectId",
      "subjectCode"
    ),
  ]);
  console.log(
    `\n9. ${rohan.name} Dashboard (Sem ${academicRecord.semester}, Div ${academicRecord.division}, Batch ${academicRecord.batch}, Status: ${academicRecord.status}):`
  );
  console.table(
    enrollments.map((e) => {
      const ica = studentIca.find(
        (m) => m.subjectId._id.toString() === e.subjectId._id.toString()
      );
      return {
        code: e.subjectId.subjectCode,
        subject: e.subjectId.name,
        enrollment: e.enrollmentType,
        icaTest1: ica ? `${ica.marksAwarded}/${ica.maxMarks}` : "Not Graded",
      };
    })
  );

  // 10. Date range query: all lectures on 2026-12-17 (UTC)
  const dayLectures = await AttendanceSession.find({
    startTime: {
      $gte: new Date("2026-12-17T00:00:00Z"),
      $lt: new Date("2026-12-18T00:00:00Z"),
    },
  })
    .populate("subjectId", "subjectCode")
    .sort({ startTime: 1 });
  console.log("\n10. Lectures on 2026-12-17 (UTC):");
  console.table(
    dayLectures.map((l) => ({
      subject: l.subjectId.subjectCode,
      type: l.type,
      batch: l.batch || "ALL",
      startTimeUTC: l.startTime.toISOString(),
      endTimeUTC: l.endTime.toISOString(),
    }))
  );

  // 11. Negative validation & index guardrail tests (all should fail)
  console.log("\n11. Validation & Index Guardrail Checks (Expected Failures):");

  await expectFailure("Over-max ICA marks (25/20)", () =>
    Ica.create({
      studentId: rohan._id,
      subjectId: cloudSubject._id,
      programmeId: programme._id,
      teacherId: hod._id,
      examType: "Test1",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: 25,
      status: "PRESENT",
      lastModifiedBy: hod._id,
    })
  );

  await expectFailure("PRESENT ICA with null marksAwarded", () =>
    Ica.create({
      studentId: rohan._id,
      subjectId: cloudSubject._id,
      programmeId: programme._id,
      teacherId: hod._id,
      examType: "Test2",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: null,
      status: "PRESENT",
      lastModifiedBy: hod._id,
    })
  );

  await expectFailure("Non-half-mark ICA score (15.3)", () =>
    Ica.create({
      studentId: rohan._id,
      subjectId: cloudSubject._id,
      programmeId: programme._id,
      teacherId: hod._id,
      examType: "Test2",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: 15.3,
      status: "PRESENT",
      lastModifiedBy: hod._id,
    })
  );

  await expectFailure("Duplicate ICA entry (same student/subject/examType/year)", () =>
    Ica.create({
      studentId: rohan._id,
      subjectId: dsSubject._id,
      programmeId: programme._id,
      teacherId: prof._id,
      examType: "Test1",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: 19,
      status: "PRESENT",
      lastModifiedBy: prof._id,
    })
  );

  await expectFailure("Duplicate attendance session", () =>
    AttendanceSession.create({
      subjectId: dsSubject._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      hours: 1,
      startTime: new Date("2026-12-17T03:30:00Z"),
      endTime: new Date("2026-12-17T04:30:00Z"),
      records: [{ studentId: rohan._id, isPresent: true }],
    })
  );

  await expectFailure("Empty attendance records ([])", () =>
    AttendanceSession.create({
      subjectId: dsSubject._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      hours: 1,
      startTime: new Date("2026-12-19T03:30:00Z"),
      endTime: new Date("2026-12-19T04:30:00Z"),
      records: [],
    })
  );

  await expectFailure("Duplicate studentId in attendance records", () =>
    AttendanceSession.create({
      subjectId: dsSubject._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      hours: 1,
      startTime: new Date("2026-12-19T03:30:00Z"),
      endTime: new Date("2026-12-19T04:30:00Z"),
      records: [
        { studentId: rohan._id, isPresent: true },
        { studentId: rohan._id, isPresent: false },
      ],
    })
  );

  await expectFailure("Hours mismatch with endTime - startTime", () =>
    AttendanceSession.create({
      subjectId: dsSubject._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      hours: 2,
      startTime: new Date("2026-12-19T03:30:00Z"),
      endTime: new Date("2026-12-19T04:30:00Z"),
      records: [{ studentId: rohan._id, isPresent: true }],
    })
  );

  await expectFailure("Invalid lecture time range (endTime <= startTime)", () =>
    AttendanceSession.create({
      subjectId: dsSubject._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      startTime: new Date("2026-12-18T05:00:00Z"),
      endTime: new Date("2026-12-18T04:00:00Z"),
      records: [{ studentId: rohan._id, isPresent: true }],
    })
  );

  await expectFailure("Invalid academicYear sequence ('2026-45')", () =>
    StudentAcademicRecord.create({
      studentId: rohan._id,
      programmeId: programme._id,
      academicYear: "2026-45",
      semester: 4,
      division: "A",
      batch: "A1",
    })
  );

  await expectFailure("Duplicate User sapId", () =>
    User.create({
      sapId: rohan.sapId,
      email: "unique.test@svkm.edu.in",
      passwordHash: "some_hash",
      role: "student",
      name: "Dup Sap",
      programmeId: programme._id,
    })
  );

  await expectFailure("Duplicate User email (global across roles)", () =>
    User.create({
      sapId: "99999999999",
      email: "rohan.patel@svkm.edu.in",
      passwordHash: "some_hash",
      role: "faculty",
      name: "Dup Email",
      designation: "Lecturer",
      programmeId: programme._id,
    })
  );

  await expectFailure("Faculty User missing designation", () =>
    User.create({
      sapId: "99999999998",
      email: "no.desig@svkm.edu.in",
      passwordHash: "some_hash",
      role: "faculty",
      name: "No Designation",
      programmeId: programme._id,
    })
  );

  await expectFailure("Student User missing programmeId", () =>
    User.create({
      sapId: "99999999997",
      email: "no.prog@svkm.edu.in",
      passwordHash: "some_hash",
      role: "student",
      name: "No Programme",
    })
  );

  await expectFailure("Semester > 16 (semester: 17)", () =>
    StudentAcademicRecord.create({
      studentId: rohan._id,
      programmeId: programme._id,
      academicYear: "2027-28",
      semester: 17,
      division: "A",
      batch: "A1",
    })
  );

  await expectFailure("Duplicate StudentEnrollment (same student/subject/year)", () =>
    StudentEnrollment.create({
      studentId: rohan._id,
      subjectId: dsSubject._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: "A1",
      enrollmentType: "REGULAR",
    })
  );

  await expectFailure("Invalid enrollmentType enum ('AUDIT')", () =>
    StudentEnrollment.create({
      studentId: rohan._id,
      subjectId: cloudSubject._id,
      programmeId: programme._id,
      academicYear: "2027-28",
      semester: 4,
      division: "A",
      batch: null,
      enrollmentType: "AUDIT",
    })
  );

  await expectFailure("Duplicate Subject (same subjectCode + syllabusYear)", () =>
    Subject.create({
      subjectCode: "CS301",
      syllabusYear: "2026",
      name: "Duplicate Data Structures",
      credits: 3,
    })
  );

  await expectFailure("Duplicate SubjectOffering (same subject/prog/year/sem)", () =>
    SubjectOffering.create({
      subjectId: dsSubject._id,
      programmeId: programme._id,
      academicYear,
      semester: 3,
      semesterStartDate: new Date("2026-07-01T00:00:00Z"),
      semesterEndDate: new Date("2026-12-24T18:29:59Z"),
      isActive: true,
    })
  );

  await expectFailure("Invalid SubjectOffering dates (semesterEndDate <= semesterStartDate)", () =>
    SubjectOffering.create({
      subjectId: dsSubject._id,
      programmeId: programme._id,
      academicYear: "2027-28",
      semester: 4,
      semesterStartDate: new Date("2027-05-01T00:00:00Z"),
      semesterEndDate: new Date("2027-01-01T00:00:00Z"),
      isActive: true,
    })
  );

  await mongoose.disconnect();
}

runTests().catch((err) => {
  console.error("Query test failed:", err);
  process.exit(1);
});
