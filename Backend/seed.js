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
  Question,
  ScheduledTest,
  QuizAttempt,
  Notification,
  TimetableSlot,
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
    TimetableSlot.deleteMany({}),
    Notification.deleteMany({}),
    QuizAttempt.deleteMany({}),
    ScheduledTest.deleteMany({}),
    Question.deleteMany({}),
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

  // 1. Organizations (3), Institutions (6) & Colleges (12)
  const [qm, symbiosis, manipal] = await Organization.insertMany([
    { organizationCode: "QM", name: "QM" },
    { organizationCode: "SYMBIOSIS", name: "Symbiosis International Group" },
    { organizationCode: "MANIPAL", name: "Manipal Academy Group" },
  ]);

  const [svkm, nmims, siu, scdl, mahe, muj] = await Institution.insertMany([
    { institutionCode: "SVKM", name: "Shri Vile Parle Kelavani Mandal", organizationId: qm._id },
    { institutionCode: "NMIMS", name: "Narsee Monjee Institute of Management Studies", organizationId: qm._id },
    { institutionCode: "SIU", name: "Symbiosis International University", organizationId: symbiosis._id },
    { institutionCode: "SCDL", name: "Symbiosis Centre for Distance Learning", organizationId: symbiosis._id },
    { institutionCode: "MAHE", name: "Manipal Academy of Higher Education", organizationId: manipal._id },
    { institutionCode: "MUJ", name: "Manipal University Jaipur", organizationId: manipal._id },
  ]);

  const [djsce, mpstme, spit, sbm, sit, sibm, scs, sms, mit, soc, foe, fom] = await College.insertMany([
    { collegeCode: "DJSCE", name: "Dwarkadas J. Sanghvi College of Engineering", institutionId: svkm._id },
    { collegeCode: "MPSTME", name: "Mukesh Patel School of Technology Management & Engineering", institutionId: nmims._id },
    { collegeCode: "SPIT", name: "Sardar Patel Institute of Technology", institutionId: svkm._id },
    { collegeCode: "SBM", name: "School of Business Management", institutionId: nmims._id },
    { collegeCode: "SIT", name: "Symbiosis Institute of Technology", institutionId: siu._id },
    { collegeCode: "SIBM", name: "Symbiosis Institute of Business Management", institutionId: siu._id },
    { collegeCode: "SCS", name: "School of Computer Studies", institutionId: scdl._id },
    { collegeCode: "SMS", name: "School of Management Studies", institutionId: scdl._id },
    { collegeCode: "MIT", name: "Manipal Institute of Technology", institutionId: mahe._id },
    { collegeCode: "SOC", name: "School of Communication", institutionId: mahe._id },
    { collegeCode: "FOE", name: "Faculty of Engineering", institutionId: muj._id },
    { collegeCode: "FOM", name: "Faculty of Management", institutionId: muj._id },
  ]);

  // 2. Programmes (24: 2 per college)
  const progSpecs = [
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_CS", name: "Bachelor of Technology in Computer Science", collegeId: djsce._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_IT", name: "Bachelor of Technology in Information Technology", collegeId: djsce._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_AI", name: "Bachelor of Technology in Artificial Intelligence", collegeId: mpstme._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_DS", name: "Bachelor of Technology in Data Science", collegeId: mpstme._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_ECE", name: "Bachelor of Technology in Electronics & Communication", collegeId: spit._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "MCA_SPIT", name: "Master of Computer Applications", collegeId: spit._id, level: "Postgraduate", deliveryMode: "On Campus", credits: 80 },
    { _id: new mongoose.Types.ObjectId(), code: "MBA_CORE", name: "Master of Business Administration", collegeId: sbm._id, level: "Postgraduate", deliveryMode: "On Campus", credits: 100 },
    { _id: new mongoose.Types.ObjectId(), code: "BBA_FINTECH", name: "BBA in Fintech", collegeId: sbm._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_CYBER", name: "B.Tech in Cyber Security", collegeId: sit._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_ROBOTICS", name: "B.Tech in Robotics & Automation", collegeId: sit._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "MBA_ANALYTICS", name: "MBA in Business Analytics", collegeId: sibm._id, level: "Postgraduate", deliveryMode: "Hybrid", credits: 96 },
    { _id: new mongoose.Types.ObjectId(), code: "MBA_FIN", name: "MBA in Finance", collegeId: sibm._id, level: "Postgraduate", deliveryMode: "On Campus", credits: 96 },
    { _id: new mongoose.Types.ObjectId(), code: "BCA_ONLINE", name: "Bachelor of Computer Applications", collegeId: scs._id, level: "Undergraduate", deliveryMode: "Online", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "MSC_DS", name: "M.Sc in Data Science", collegeId: scs._id, level: "Postgraduate", deliveryMode: "Online", credits: 80 },
    { _id: new mongoose.Types.ObjectId(), code: "PGDM_EXEC", name: "PG Diploma in Management", collegeId: sms._id, level: "Diploma", deliveryMode: "Online", credits: 45 },
    { _id: new mongoose.Types.ObjectId(), code: "BBA_INTL", name: "BBA in International Business", collegeId: sms._id, level: "Undergraduate", deliveryMode: "Hybrid", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_CLOUD", name: "B.Tech in Cloud Engineering", collegeId: mit._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_IOT", name: "B.Tech in Internet of Things", collegeId: mit._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BA_MEDIA", name: "BA in Media & Communication", collegeId: soc._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "MA_JOURNALISM", name: "MA in Digital Journalism", collegeId: soc._id, level: "Postgraduate", deliveryMode: "Hybrid", credits: 80 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_MECH", name: "B.Tech in Mechanical Engineering", collegeId: foe._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BTECH_CIVIL", name: "B.Tech in Civil Engineering", collegeId: foe._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 160 },
    { _id: new mongoose.Types.ObjectId(), code: "BCOM_HONS", name: "B.Com (Honours)", collegeId: fom._id, level: "Undergraduate", deliveryMode: "On Campus", credits: 120 },
    { _id: new mongoose.Types.ObjectId(), code: "MBA_MKT", name: "MBA in Marketing", collegeId: fom._id, level: "Postgraduate", deliveryMode: "On Campus", credits: 96 },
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

  // 4. Students (30/div for first 4 programmes = 360, 15/div for remaining 20 = 900 -> 1,260 total)
  const fixedNames = [
    { name: "Rohan Patel", email: "rohan.patel@svkm.edu.in", area: "Borivali" },
    { name: "Ananya Iyer", email: "ananya.iyer@svkm.edu.in", area: "Dadar" },
    { name: "Kabir Mehta", email: "kabir.mehta@svkm.edu.in", area: "Bandra" },
    { name: "Sneha Nair", email: "sneha.nair@svkm.edu.in", area: "Powai" },
  ];

  const divisions = ["A", "B", "C"];
  const studentDocs = [];
  const studentMeta = [];
  let stuGlobalCounter = 0;

  for (let pIdx = 0; pIdx < progSpecs.length; pIdx += 1) {
    const prog = progSpecs[pIdx];
    const perDiv = pIdx < 4 ? 30 : 12;
    for (let dIdx = 0; dIdx < divisions.length; dIdx += 1) {
      const division = divisions[dIdx];
      for (let s = 0; s < perDiv; s += 1) {
        const globalIdx = stuGlobalCounter;
        stuGlobalCounter += 1;
        const sapId = `6000422${String(globalIdx + 1).padStart(4, "0")}`;
        const batch = s < Math.ceil(perDiv / 2) ? `${division}1` : `${division}2`;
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
          phone: `+9198765${String(globalIdx + 1).padStart(5, "0")}`,
          address: `${preset ? preset.area : AREAS[globalIdx % AREAS.length]}, Mumbai`,
        });

        studentMeta.push({ progIdx: pIdx, programmeId: prog._id, division, batch });
      }
    }
  }

  const adminDocs = [
    {
      sapId: "10000000001",
      email: "admin@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "super_admin",
      name: "System Admin",
      phone: "+919876500000",
    },
    {
      sapId: "10000000002",
      email: "orgadmin.qm@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "org_admin",
      organizationId: qm._id,
      name: "QM Org Admin",
      phone: "+919876500001",
    },
    {
      sapId: "10000000003",
      email: "instadmin.svkm@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "institute_admin",
      institutionId: svkm._id,
      name: "SVKM Institute Admin",
      phone: "+919876500002",
    },
    {
      sapId: "10000000004",
      email: "instadmin.nmims@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "institute_admin",
      institutionId: nmims._id,
      name: "NMIMS Institute Admin",
      phone: "+919876500003",
    },
    {
      sapId: "10000000005",
      email: "collegeadmin.djsce@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "college_admin",
      collegeId: djsce._id,
      name: "DJSCE College Admin",
      phone: "+919876500004",
    },
    {
      sapId: "10000000006",
      email: "collegeadmin.mpstme@svkm.edu.in",
      passwordHash: defaultPasswordHash,
      role: "admin",
      adminType: "college_admin",
      collegeId: mpstme._id,
      name: "MPSTME College Admin",
      phone: "+919876500005",
    },
  ];

  const insertedUsers = await User.insertMany([
    ...adminDocs,
    ...facultyDocs,
    ...studentDocs,
  ]);

  const faculty = insertedUsers.slice(adminDocs.length, adminDocs.length + facultyDocs.length);
  const students = insertedUsers.slice(adminDocs.length + facultyDocs.length);
  const hod = faculty[0];
  const prof = faculty[1];

  const programmes = await Programme.insertMany(
    progSpecs.map((p, idx) => ({
      _id: p._id,
      programmeCode: p.code,
      name: p.name,
      level: p.level,
      deliveryMode: p.deliveryMode,
      credits: p.credits,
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

  const extraUniqueSpecs = [];
  const TOPIC_NAMES = [
    "Algorithms & Complexity", "Software Testing", "Distributed Systems",
    "Quantum Computing", "Computer Vision", "Financial Econometrics",
    "Operations Research", "Digital Marketing", "Supply Chain Systems",
    "Ethical Hacking", "Network Forensics", "Embedded Systems",
    "Autonomous Control", "Predictive Modeling", "Corporate Finance",
    "UI/UX Engineering", "Big Data Pipelines", "Edge Computing",
    "Media Ethics", "Broadcast Production", "Thermodynamics",
    "Structural Analysis", "Business Law", "Brand Strategy",
  ];
  for (let pIdx = 4; pIdx < progSpecs.length; pIdx += 1) {
    const prefix = progSpecs[pIdx].code.replace(/[^A-Z]/g, "").slice(0, 4);
    for (let u = 1; u <= 3; u += 1) {
      extraUniqueSpecs.push({
        subjectCode: `${prefix}${300 + pIdx * 3 + u}`,
        syllabusYear: "2026",
        name: `${TOPIC_NAMES[(pIdx + u) % TOPIC_NAMES.length]} (${progSpecs[pIdx].code})`,
        credits: u === 2 ? 3 : 4,
        isElective: u === 3,
        hasTheory: true,
        hasLab: u !== 2,
      });
    }
  }
  const extraUniqueSubjects = await Subject.insertMany(extraUniqueSpecs);

  const sharedSubjects = [sShared1, sShared2, sShared3, sShared4];
  const uniqueByProg = [
    [csU1, csU2, csU3],
    [itU1, itU2, itU3],
    [aiU1, aiU2, aiU3],
    [dsU1, dsU2, dsU3],
  ];
  for (let pIdx = 4; pIdx < progSpecs.length; pIdx += 1) {
    const base = (pIdx - 4) * 3;
    uniqueByProg.push(extraUniqueSubjects.slice(base, base + 3));
  }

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
  const createdAllocations = await SubjectAllocation.insertMany(allocations);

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
  for (let i = 0; i < enrollments.length; i += 1000) {
    await StudentEnrollment.insertMany(enrollments.slice(i, i + 1000));
  }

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

    for (let lec = 0; lec < 8; lec += 1) {
      const dayOffset = lec * 12 + (aIdx % 6);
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
        isExtra: lec === 7,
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

  // 11. Question Bank (MCQs for shared subjects)
  const questionTemplates = [
    {
      subjectId: sShared1._id,
      teacherId: prof._id,
      questionText: "What is the worst-case time complexity of binary search on a sorted array of size n?",
      options: ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Searching",
    },
    {
      subjectId: sShared1._id,
      teacherId: prof._id,
      questionText: "Which data structure follows the FIFO (First-In, First-Out) principle?",
      options: ["Stack", "Queue", "Binary Search Tree", "Graph"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Linear Structures",
    },
    {
      subjectId: sShared1._id,
      teacherId: faculty[0]._id,
      questionText: "Which traversal of a Binary Search Tree yields elements in sorted ascending order?",
      options: ["Preorder", "Inorder", "Postorder", "Level-order"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Trees",
    },
    {
      subjectId: sShared1._id,
      teacherId: faculty[0]._id,
      questionText: "What is the average-case time complexity for lookup in a well-sized hash table?",
      options: ["O(1)", "O(log n)", "O(n)", "O(n^2)"],
      correctOptionIndex: 0,
      marks: 2,
      topic: "Hashing",
    },
    {
      subjectId: sShared1._id,
      teacherId: prof._id,
      questionText: "Which algorithm is commonly used to find shortest paths from a single source in a non-negative weighted graph?",
      options: ["Kruskal's", "Dijkstra's", "Prim's", "Floyd-Warshall"],
      correctOptionIndex: 1,
      marks: 2,
      topic: "Graphs",
    },
    {
      subjectId: sShared2._id,
      teacherId: faculty[2]._id,
      questionText: "Which cloud service model provides virtualized computing resources over the internet?",
      options: ["SaaS", "PaaS", "IaaS", "FaaS"],
      correctOptionIndex: 2,
      marks: 1,
      topic: "Cloud Models",
    },
    {
      subjectId: sShared2._id,
      teacherId: faculty[2]._id,
      questionText: "Which technique automatically adjusts compute capacity based on incoming traffic load?",
      options: ["Sharding", "Auto-scaling", "Checkpointing", "Snapshotting"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Elasticity",
    },
    {
      subjectId: sShared3._id,
      teacherId: faculty[3]._id,
      questionText: "Which normal form eliminates transitive functional dependencies?",
      options: ["1NF", "2NF", "3NF", "UNF"],
      correctOptionIndex: 2,
      marks: 1,
      topic: "Normalization",
    },
    {
      subjectId: sShared3._id,
      teacherId: faculty[3]._id,
      questionText: "In ACID properties of transactions, what does 'I' stand for?",
      options: ["Integrity", "Isolation", "Indexing", "Idempotency"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Transactions",
    },
    {
      subjectId: sShared4._id,
      teacherId: prof._id,
      questionText: "What is the negation of the statement 'For all x, P(x)'?",
      options: ["For all x, not P(x)", "There exists x such that not P(x)", "There exists x such that P(x)", "P(x) implies Q(x)"],
      correctOptionIndex: 1,
      marks: 1,
      topic: "Predicate Logic",
    },
  ];
  const createdQuestions = await Question.insertMany(questionTemplates);

  // 12. Timetable Slots (Weekly schedule across BTECH_CS & other programmes)
  const timetableSlots = [];
  const csTheoryAllocs = createdAllocations.filter(
    (a) => a.programmeId.equals(programmes[0]._id) && a.type === "Theory"
  );
  const csLabAllocs = createdAllocations.filter(
    (a) => a.programmeId.equals(programmes[0]._id) && a.type === "Lab"
  );
  const slotHours = [
    ["09:00", "10:00"],
    ["10:00", "11:00"],
    ["11:15", "12:15"],
    ["13:15", "14:15"],
    ["14:15", "15:15"],
  ];

  const makeSlot = (al, dayOfWeek, startTime, endTime, room) => ({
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
    room,
  });

  // Guarantee Prof. R. Verma (CS301 Div A) has clean Mon/Wed Theory + Tue/Thu Lab slots
  const cs301TheoryA = csTheoryAllocs.find((a) => a.subjectId.equals(sShared1._id) && a.division === "A");
  const cs301LabA1 = csLabAllocs.find((a) => a.subjectId.equals(sShared1._id) && a.division === "A" && a.batch === "A1");
  const cs301LabA2 = csLabAllocs.find((a) => a.subjectId.equals(sShared1._id) && a.division === "A" && a.batch === "A2");
  const cs305TheoryB = csTheoryAllocs.find((a) => a.subjectId.equals(sShared4._id) && a.division === "B");

  if (cs301TheoryA) {
    timetableSlots.push(
      makeSlot(cs301TheoryA, 1, "09:00", "10:00", "CR-401"),
      makeSlot(cs301TheoryA, 3, "09:00", "10:00", "CR-401")
    );
  }
  if (cs301LabA1) {
    timetableSlots.push(makeSlot(cs301LabA1, 2, "11:00", "13:00", "Lab-1"));
  }
  if (cs301LabA2) {
    timetableSlots.push(makeSlot(cs301LabA2, 4, "11:00", "13:00", "Lab-2"));
  }
  if (cs305TheoryB) {
    timetableSlots.push(makeSlot(cs305TheoryB, 5, "10:00", "11:00", "CR-402"));
  }

  // Add remaining Division A Theory classes for BTECH_CS on non-conflicting slots
  const extraDivATheory = csTheoryAllocs.filter(
    (a) => a.division === "A" && !a.subjectId.equals(sShared1._id)
  );
  const nonConflictingDivASlots = [
    [1, "10:00", "11:00"],
    [2, "09:00", "10:00"],
    [3, "13:15", "14:15"],
    [4, "14:15", "15:15"],
  ];
  for (let idx = 0; idx < extraDivATheory.length && idx < nonConflictingDivASlots.length; idx += 1) {
    const al = extraDivATheory[idx];
    const [dayOfWeek, st, et] = nonConflictingDivASlots[idx];
    timetableSlots.push(makeSlot(al, dayOfWeek, st, et, `CR-40${idx + 3}`));
  }
  if (timetableSlots.length > 0) {
    await TimetableSlot.insertMany(timetableSlots);
  }

  // 14. Scheduled Tests & Online Quizzes + Quiz Attempts
  const now = new Date();
  const cs1Questions = createdQuestions.filter((q) => q.subjectId.equals(sShared1._id));
  const pastQuizStart = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const pastQuizEnd = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const upcomingTest1Start = new Date(now.getTime() + 2 * oneDayMs);
  upcomingTest1Start.setHours(10, 0, 0, 0);
  const upcomingTest1End = new Date(upcomingTest1Start.getTime() + 60 * 60 * 1000);

  const upcomingQuizStart = new Date(now.getTime() + 4 * oneDayMs);
  upcomingQuizStart.setHours(14, 0, 0, 0);
  const upcomingQuizEnd = new Date(upcomingQuizStart.getTime() + 20 * 60 * 1000);

  const [endedQuiz] = await ScheduledTest.insertMany([
    {
      programmeId: programmes[0]._id,
      subjectId: sShared1._id,
      teacherId: prof._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      title: "DSA Pop Quiz 1",
      examType: "Online",
      startTime: pastQuizStart,
      endTime: pastQuizEnd,
      room: "Online",
      maxMarks: cs1Questions.reduce((sum, q) => sum + q.marks, 0),
      instructions: "Closed-book MCQ quiz covering Searching, Trees, and Hashing.",
      isOnlineQuiz: true,
      quizStatus: "published",
      publishedAt: pastQuizStart,
      teacherEndNotifiedAt: pastQuizEnd,
      durationMinutes: 15,
      questionCount: cs1Questions.length,
      quizQuestions: cs1Questions.map((q) => ({
        questionId: q._id,
        questionText: q.questionText,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        marks: q.marks,
      })),
    },
    {
      programmeId: programmes[0]._id,
      subjectId: sShared1._id,
      teacherId: prof._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      title: "Unit Test 1",
      examType: "Offline",
      startTime: upcomingTest1Start,
      endTime: upcomingTest1End,
      room: "CR-401",
      maxMarks: 20,
      instructions: "Modules 1 to 3. Scientific calculators allowed.",
      isOnlineQuiz: false,
      durationMinutes: 60,
    },
    {
      programmeId: programmes[0]._id,
      subjectId: sShared1._id,
      teacherId: prof._id,
      academicYear,
      semester: 3,
      division: "A",
      batch: null,
      title: "DSA Practice Quiz 2",
      examType: "Online",
      startTime: upcomingQuizStart,
      endTime: upcomingQuizEnd,
      room: "Online",
      maxMarks: cs1Questions.reduce((sum, q) => sum + q.marks, 0),
      instructions: "Online proctored quiz.",
      isOnlineQuiz: true,
      quizStatus: "scheduled",
      durationMinutes: 20,
      questionCount: cs1Questions.length,
      quizQuestions: cs1Questions.map((q) => ({
        questionId: q._id,
        questionText: q.questionText,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        marks: q.marks,
      })),
    },
  ]);

  // Seed QuizAttempts for Div A students on endedQuiz
  const quizAttempts = csDivA.slice(0, 12).map((stu, idx) => {
    const answers = cs1Questions.map((q, qIdx) => ({
      questionId: q._id,
      selectedOptionIndex: (idx + qIdx) % 3 === 0 ? q.correctOptionIndex : (q.correctOptionIndex + 1) % 4,
    }));
    const rawScore = cs1Questions.reduce((sum, q, qIdx) => {
      return answers[qIdx].selectedOptionIndex === q.correctOptionIndex ? sum + q.marks : sum;
    }, 0);
    return {
      scheduledTestId: endedQuiz._id,
      studentId: stu._id,
      answers,
      status: "submitted",
      startedAt: pastQuizStart,
      expiresAt: pastQuizEnd,
      submittedAt: new Date(pastQuizStart.getTime() + 10 * 60 * 1000),
      rawScore,
      maxScore: endedQuiz.maxMarks,
    };
  });
  await QuizAttempt.insertMany(quizAttempts);

  // 15. ICA Marks (Test1 for BTECH_CS Div A CS301)
  const icaDocs = csDivA.map((stu, idx) => {
    const isAbsent = idx === 4;
    return {
      studentId: stu._id,
      subjectId: sShared1._id,
      programmeId: programmes[0]._id,
      teacherId: prof._id,
      examType: "Test1",
      academicYear,
      semester: 3,
      maxMarks: 20,
      marksAwarded: isAbsent ? null : 12 + (idx % 8),
      status: isAbsent ? "ABSENT" : "PRESENT",
      lastModifiedBy: prof._id,
    };
  });
  await Ica.insertMany(icaDocs);

  // 16. Notifications (for Div A students & Prof. R. Verma)
  const notifs = [
    {
      recipientId: prof._id,
      senderId: null,
      type: "QUIZ_ENDED",
      title: `Quiz Ended: ${endedQuiz.title}`,
      message: `Your quiz "${endedQuiz.title}" for CS301 (Div A) is now over. Open the Academic Calendar to review results and attendance.`,
      scheduledTestId: endedQuiz._id,
      isRead: false,
    },
    ...csDivA.slice(0, 10).map((stu) => ({
      recipientId: stu._id,
      senderId: prof._id,
      type: "TEST_SCHEDULED",
      title: "Test Scheduled: Unit Test 1",
      message: `Prof. R. Verma scheduled Unit Test 1 for CS301 (Data Structures) in CR-401.`,
      scheduledTestId: endedQuiz._id,
      isRead: false,
    })),
  ];
  await Notification.insertMany(notifs);

  console.log(
    `Seeded 3 organizations (QM, SYMBIOSIS, MANIPAL), 6 institutions, 12 colleges, ${programmes.length} programmes, ${offerings.length} offerings, ${faculty.length} teachers, ${students.length} students, ${sessions.length} lectures, ${timetableSlots.length} timetable slots, ${createdQuestions.length} questions, 3 tests/quizzes, ${icaDocs.length} ICA records!`
  );

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
