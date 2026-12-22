const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const {
  Organization,
  Institution,
  College,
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

const FIRST_NAMES = [
  "Rohan", "Ananya", "Kabir", "Sneha", "Aarav", "Diya", "Vihaan", "Ishita",
  "Arjun", "Meera", "Aditya", "Nisha", "Siddharth", "Pooja", "Karan", "Tanvi",
  "Rahul", "Kavya", "Dev", "Riya",
];

const LAST_NAMES = [
  "Patel", "Iyer", "Mehta", "Nair", "Sharma", "Verma", "Desai", "Kulkarni",
  "Joshi", "Rao", "Gupta", "Shah", "Menon", "Bhat", "Shetty",
];

const AREAS = [
  "Borivali", "Dadar", "Bandra", "Powai", "Juhu", "Andheri", "Goregaon",
  "Malad", "Santacruz", "Vile Parle", "Chembur", "Thane",
];

async function seed() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  console.log("Connected to SVKM MongoDB");

  for (const legacyCol of ["faculty", "students"]) {
    await mongoose.connection.db.dropCollection(legacyCol).catch(() => {});
  }

  await Promise.all([
    AttendanceSession.deleteMany({}),
    Ica.deleteMany({}),
    StudentEnrollment.deleteMany({}),
    SubjectAllocation.deleteMany({}),
    SubjectOffering.deleteMany({}),
    Subject.deleteMany({}),
    StudentAcademicRecord.deleteMany({}),
    Programme.deleteMany({}),
    College.deleteMany({}),
    Institution.deleteMany({}),
    Organization.deleteMany({}),
    User.deleteMany({}),
  ]);
  console.log("Cleared existing collections");

  const defaultPasswordHash = await bcrypt.hash("password123", 10);
  const academicYear = "2026-27";

  // 1. Organization (1), Institutions (2) & Colleges (2)
  const qm = await Organization.create({
    organizationCode: "QM",
    name: "QM",
  });

  const [svkm, nmims] = await Institution.insertMany([
    {
      institutionCode: "SVKM",
      name: "Shri Vile Parle Kelavani Mandal",
      organizationId: qm._id,
    },
    {
      institutionCode: "NMIMS",
      name: "Narsee Monjee Institute of Management Studies",
      organizationId: qm._id,
    },
  ]);

  const [djsce, mpstme] = await College.insertMany([
    {
      collegeCode: "DJSCE",
      name: "Dwarkadas J. Sanghvi College of Engineering",
      institutionId: svkm._id,
    },
    {
      collegeCode: "MPSTME",
      name: "Mukesh Patel School of Technology Management & Engineering",
      institutionId: nmims._id,
    },
  ]);

  // 2. Programmes (4: 2 per college)
  const progSpecs = [
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_CS", name: "Bachelor of Technology in Computer Science", collegeId: djsce._id },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_IT", name: "Bachelor of Technology in Information Technology", collegeId: djsce._id },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_AI", name: "Bachelor of Technology in Artificial Intelligence", collegeId: mpstme._id },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_DS", name: "Bachelor of Technology in Data Science", collegeId: mpstme._id },
  ];

  // 3. Teachers (20: 5 per programme)
  const presetFaculty = [
    { name: "Dr. A. Sharma", email: "a.sharma@svkm.edu.in", designation: "Professor & HOD" },
    { name: "Prof. R. Verma", email: "r.verma@svkm.edu.in", designation: "Assistant Professor" },
    { name: "Prof. K. Desai", email: "k.desai@svkm.edu.in", designation: "Associate Professor" },
    { name: "Dr. M. Kulkarni", email: "m.kulkarni@svkm.edu.in", designation: "Professor" },
    { name: "Prof. S. Joshi", email: "s.joshi@svkm.edu.in", designation: "Assistant Professor" },
  ];

  const facultyDocs = [];
  for (let pIdx = 0; pIdx < progSpecs.length; pIdx += 1) {
    const prog = progSpecs[pIdx];
    for (let t = 0; t < 5; t += 1) {
      const globalIdx = pIdx * 5 + t;
      const sapId = `50001230${String(globalIdx + 1).padStart(3, "0")}`;
      const preset = globalIdx < 5 ? presetFaculty[globalIdx] : null;
      const first = FIRST_NAMES[(globalIdx * 3) % FIRST_NAMES.length];
      const last = LAST_NAMES[(globalIdx * 5) % LAST_NAMES.length];
      facultyDocs.push({
        sapId,
        email: preset ? preset.email : `faculty.${sapId}@svkm.edu.in`,
        passwordHash: defaultPasswordHash,
        role: "faculty",
        name: preset ? preset.name : `${t === 0 ? "Dr." : "Prof."} ${first} ${last}`,
        designation: preset ? preset.designation : t === 0 ? "Professor & HOD" : "Assistant Professor",
        programmeId: prog._id,
        collegeId: prog.collegeId,
        phone: `+91987650${String(globalIdx + 1).padStart(4, "0")}`,
        address: `${AREAS[globalIdx % AREAS.length]}, Mumbai`,
      });
    }
  }

  // 4. Students (360: 4 programmes * 3 divisions * 30 students; 15/15 per batch)
  const fixedNames = [
    { name: "Rohan Patel", email: "rohan.patel@svkm.edu.in", area: "Borivali" },
    { name: "Ananya Iyer", email: "ananya.iyer@svkm.edu.in", area: "Dadar" },
    { name: "Kabir Mehta", email: "kabir.mehta@svkm.edu.in", area: "Bandra" },
    { name: "Sneha Nair", email: "sneha.nair@svkm.edu.in", area: "Powai" },
  ];

  const divisions = ["A", "B", "C"];
  const studentDocs = [];
  const studentMeta = [];

  for (let pIdx = 0; pIdx < progSpecs.length; pIdx += 1) {
    const prog = progSpecs[pIdx];
    for (let dIdx = 0; dIdx < divisions.length; dIdx += 1) {
      const division = divisions[dIdx];
      for (let s = 0; s < 30; s += 1) {
        const globalIdx = pIdx * 90 + dIdx * 30 + s;
        const sapId = `60004220${String(globalIdx + 1).padStart(3, "0")}`;
        const batch = s < 15 ? `${division}1` : `${division}2`;
        const preset = globalIdx < 4 ? fixedNames[globalIdx] : null;
        const first = FIRST_NAMES[globalIdx % FIRST_NAMES.length];
        const last = LAST_NAMES[Math.floor(globalIdx / FIRST_NAMES.length) % LAST_NAMES.length];

        studentDocs.push({
          sapId,
          email: preset ? preset.email : `student.${sapId}@svkm.edu.in`,
          passwordHash: defaultPasswordHash,
          role: "student",
          name: preset ? preset.name : `${first} ${last}`,
          programmeId: prog._id,
          collegeId: prog.collegeId,
          phone: `+91987651${String(globalIdx + 1).padStart(4, "0")}`,
          address: `${preset ? preset.area : AREAS[globalIdx % AREAS.length]}, Mumbai`,
        });

        studentMeta.push({ progIdx: pIdx, programmeId: prog._id, division, batch });
      }
    }
  }

  const insertedUsers = await User.insertMany([
    {
      sapId: "10000000001",
      email: "admin@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      name: "System Admin",
      phone: "+919876500000",
    },
    ...facultyDocs,
    ...studentDocs,
  ]);

  const faculty = insertedUsers.slice(1, 21);
  const students = insertedUsers.slice(21);
  const hod = faculty[0];
  const prof = faculty[1];

  const programmes = await Programme.insertMany(
    progSpecs.map((p, idx) => ({
      _id: p._id,
      programmeCode: p.code,
      name: p.name,
      hodId: faculty[idx * 5]._id,
      collegeId: p.collegeId,
    }))
  );

  // 5. Student Academic Records (360)
  await StudentAcademicRecord.insertMany(
    students.map((stu, idx) => ({
      studentId: stu._id,
      programmeId: studentMeta[idx].programmeId,
      academicYear,
      semester: 3,
      division: studentMeta[idx].division,
      batch: studentMeta[idx].batch,
      status: "ACTIVE",
    }))
  );

  // 6. Subjects: 4 overlapping + 3 unique per programme (12 unique) + 1 inactive old scheme
  const [
    dsOld,
    sShared1,
    sShared2,
    sShared3,
    sShared4,
    csU1, csU2, csU3,
    itU1, itU2, itU3,
    aiU1, aiU2, aiU3,
    dsU1, dsU2, dsU3,
  ] = await Subject.insertMany([
    { subjectCode: "CS301", syllabusYear: "2023", name: "Data Structures", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "CS301", syllabusYear: "2026", name: "Data Structures (2026 Scheme)", credits: 3, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "CS302", syllabusYear: "2023", name: "Cloud Computing", credits: 3, isElective: true, hasTheory: true, hasLab: false },
    { subjectCode: "CS303", syllabusYear: "2026", name: "Database Management Systems", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "CS305", syllabusYear: "2026", name: "Discrete Mathematics", credits: 3, isElective: false, hasTheory: true, hasLab: false },

    // BTECH_CS unique (3)
    { subjectCode: "CS304", syllabusYear: "2026", name: "Computer Networks", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "CS306", syllabusYear: "2026", name: "Operating Systems", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "CS307", syllabusYear: "2026", name: "Compiler Design", credits: 3, isElective: false, hasTheory: true, hasLab: false },

    // BTECH_IT unique (3)
    { subjectCode: "IT301", syllabusYear: "2026", name: "Web Engineering", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "IT302", syllabusYear: "2026", name: "Information Security", credits: 3, isElective: false, hasTheory: true, hasLab: false },
    { subjectCode: "IT303", syllabusYear: "2026", name: "Software Architecture", credits: 4, isElective: false, hasTheory: true, hasLab: true },

    // BTECH_AI unique (3)
    { subjectCode: "AI301", syllabusYear: "2026", name: "Machine Learning", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "AI302", syllabusYear: "2026", name: "Deep Learning", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "AI303", syllabusYear: "2026", name: "Natural Language Processing", credits: 3, isElective: false, hasTheory: true, hasLab: false },

    // BTECH_DS unique (3)
    { subjectCode: "DS301", syllabusYear: "2026", name: "Statistical Modeling", credits: 3, isElective: false, hasTheory: true, hasLab: false },
    { subjectCode: "DS302", syllabusYear: "2026", name: "Big Data Analytics", credits: 4, isElective: false, hasTheory: true, hasLab: true },
    { subjectCode: "DS303", syllabusYear: "2026", name: "Data Visualization", credits: 4, isElective: false, hasTheory: true, hasLab: true },
  ]);

  const sharedSubjects = [sShared1, sShared2, sShared3, sShared4];
  const uniqueByProg = [
    [csU1, csU2, csU3],
    [itU1, itU2, itU3],
    [aiU1, aiU2, aiU3],
    [dsU1, dsU2, dsU3],
  ];

  // 7. Subject Offerings (7 active per programme = 28 active + 1 inactive)
  const semesterStartDate = new Date("2026-07-01T00:00:00Z");
  const semesterEndDate = new Date("2026-12-24T18:29:59Z");

  const offerings = [
    { subjectId: dsOld._id, programmeId: programmes[0]._id, academicYear, semester: 3, semesterStartDate, semesterEndDate, isActive: false },
  ];
  for (let pIdx = 0; pIdx < programmes.length; pIdx += 1) {
    const progSubjects = [...sharedSubjects, ...uniqueByProg[pIdx]];
    for (const sub of progSubjects) {
      offerings.push({
        subjectId: sub._id,
        programmeId: programmes[pIdx]._id,
        academicYear,
        semester: 3,
        semesterStartDate,
        semesterEndDate,
        isActive: true,
      });
    }
  }
  await SubjectOffering.insertMany(offerings);

  // 8. Subject Allocations (across all 4 programmes & 20 teachers)
  const allocations = [];
  for (let pIdx = 0; pIdx < programmes.length; pIdx += 1) {
    const prog = programmes[pIdx];
    const progFaculty = faculty.slice(pIdx * 5, pIdx * 5 + 5);
    const progSubjects = [...sharedSubjects, ...uniqueByProg[pIdx]];

    for (let sIdx = 0; sIdx < progSubjects.length; sIdx += 1) {
      const sub = progSubjects[sIdx];
      for (let dIdx = 0; dIdx < divisions.length; dIdx += 1) {
        const div = divisions[dIdx];
        // Keep Prof. R. Verma (progFaculty[1]) on BTECH_CS CS301 Div A (ALL, A1, A2) & CS305 Div B
        let teacher = progFaculty[(sIdx + dIdx) % 5];
        if (pIdx === 0 && sub._id.equals(sShared1._id) && div === "A") teacher = prof;
        if (pIdx === 0 && sub._id.equals(sShared4._id) && div === "B") teacher = prof;

        allocations.push({
          programmeId: prog._id,
          teacherId: teacher._id,
          subjectId: sub._id,
          academicYear,
          semester: 3,
          division: div,
          batch: null,
          type: "Theory",
        });

        if (sub.hasLab && dIdx === 0) {
          allocations.push({
            programmeId: prog._id,
            teacherId: teacher._id,
            subjectId: sub._id,
            academicYear,
            semester: 3,
            division: div,
            batch: `${div}1`,
            type: "Lab",
          });
          allocations.push({
            programmeId: prog._id,
            teacherId: teacher._id,
            subjectId: sub._id,
            academicYear,
            semester: 3,
            division: div,
            batch: `${div}2`,
            type: "Lab",
          });
        }
      }
    }
  }
  await SubjectAllocation.insertMany(allocations);

  // 9. Student Enrollments (all 7 subjects per student)
  const enrollments = [];
  for (let i = 0; i < students.length; i += 1) {
    const stu = students[i];
    const meta = studentMeta[i];
    const progSubjects = [...sharedSubjects, ...uniqueByProg[meta.progIdx]];
    for (const sub of progSubjects) {
      enrollments.push({
        studentId: stu._id,
        subjectId: sub._id,
        programmeId: meta.programmeId,
        academicYear,
        semester: 3,
        division: meta.division,
        batch: sub.hasLab ? meta.batch : null,
        enrollmentType: sub.isElective ? "ELECTIVE" : "REGULAR",
      });
    }
  }
  await StudentEnrollment.insertMany(enrollments);

  // 10. Attendance Sessions (Dec 17 for testQueries + 15 lectures per allocation across Jul-Oct 2026)
  const rosterMap = new Map();
  for (let i = 0; i < students.length; i += 1) {
    const m = studentMeta[i];
    const kAll = `${m.programmeId}:${m.division}:ALL`;
    const kBatch = `${m.programmeId}:${m.division}:${m.batch}`;
    if (!rosterMap.has(kAll)) rosterMap.set(kAll, []);
    if (!rosterMap.has(kBatch)) rosterMap.set(kBatch, []);
    rosterMap.get(kAll).push(students[i]);
    rosterMap.get(kBatch).push(students[i]);
  }

  const csDivA = rosterMap.get(`${programmes[0]._id}:A:ALL`);
  const csBatchA1 = rosterMap.get(`${programmes[0]._id}:A:A1`);

  const sessions = [
    {
      subjectId: sShared1._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programmes[0]._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      type: "Theory",
      hours: 1,
      isExtra: false,
      startTime: new Date("2026-12-17T03:30:00Z"),
      endTime: new Date("2026-12-17T04:30:00Z"),
      records: csDivA.map((s, idx) => ({ studentId: s._id, isPresent: idx !== 2 })),
    },
    {
      subjectId: sShared1._id,
      teacherId: prof._id,
      markedBy: prof._id,
      programmeId: programmes[0]._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: "A1",
      type: "Lab",
      hours: 2,
      isExtra: false,
      startTime: new Date("2026-12-17T05:30:00Z"),
      endTime: new Date("2026-12-17T07:30:00Z"),
      records: csBatchA1.map((s, idx) => ({ studentId: s._id, isPresent: idx !== 1 })),
    },
  ];

  const jul1Ms = new Date("2026-07-01T02:30:00Z").getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;

  for (let aIdx = 0; aIdx < allocations.length; aIdx += 1) {
    const alloc = allocations[aIdx];
    const roster = rosterMap.get(`${alloc.programmeId}:${alloc.division}:${alloc.batch || "ALL"}`) || [];
    const hours = alloc.type === "Lab" ? 2 : 1;

    for (let lec = 0; lec < 15; lec += 1) {
      const dayOffset = lec * 7 + (aIdx % 6);
      const slotMinutes = (aIdx % 12) * 30;
      const startTime = new Date(jul1Ms + dayOffset * oneDayMs + slotMinutes * 60 * 1000);
      const endTime = new Date(startTime.getTime() + hours * 60 * 60 * 1000);

      sessions.push({
        subjectId: alloc.subjectId,
        teacherId: alloc.teacherId,
        markedBy: alloc.teacherId,
        programmeId: alloc.programmeId,
        academicYear,
        semester: 3,
        division: alloc.division,
        batch: alloc.batch,
        type: alloc.type,
        hours,
        isExtra: lec === 14,
        startTime,
        endTime,
        records: roster.map((s, sIdx) => {
          const bucket = sIdx % 10;
          const absentMod = bucket < 2 ? 3 : bucket < 5 ? 5 : 10;
          return {
            studentId: s._id,
            isPresent: (lec + sIdx + aIdx) % absentMod !== 0,
          };
        }),
      });
    }
  }

  for (let i = 0; i < sessions.length; i += 200) {
    await AttendanceSession.insertMany(sessions.slice(i, i + 200));
  }

  // 11. ICA Marks (CS301 Test1 for all 360 students)
  const icaDocs = students.map((stu, idx) => {
    const m = studentMeta[idx];
    const teacher = idx < 30 ? prof._id : faculty[m.progIdx * 5]._id;
    const isAbsent = idx === 2 || (idx > 3 && idx % 17 === 0);
    const marks = idx === 0 ? 18 : idx === 1 ? 15 : idx === 3 ? 19 : isAbsent ? null : 12 + (idx % 9);
    return {
      studentId: stu._id,
      subjectId: sShared1._id,
      programmeId: m.programmeId,
      teacherId: teacher,
      examType: "Test1",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: marks,
      status: isAbsent ? "ABSENT" : "PRESENT",
      lastModifiedBy: teacher,
    };
  });
  await Ica.insertMany(icaDocs);

  console.log(
    `Seeded QM: 2 institutions (SVKM -> DJSCE, NMIMS -> MPSTME), 4 programmes (2/college), 7 active subjects/prog (4 shared + 3 unique), ${faculty.length} teachers (5/prog), ${students.length} students (30/div, 15/15 batch), ${sessions.length} lectures!`
  );

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
