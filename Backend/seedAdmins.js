const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Organization, Institution, College, User } = require("./models");

async function seedAdmins() {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is missing in .env");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });

  const [qm, svkm, nmims, djsce, mpstme] = await Promise.all([
    Organization.findOne({ organizationCode: "QM", isDeleted: { $ne: true } }).lean(),
    Institution.findOne({ institutionCode: "SVKM", isDeleted: { $ne: true } }).lean(),
    Institution.findOne({ institutionCode: "NMIMS", isDeleted: { $ne: true } }).lean(),
    College.findOne({ collegeCode: "DJSCE", isDeleted: { $ne: true } }).lean(),
    College.findOne({ collegeCode: "MPSTME", isDeleted: { $ne: true } }).lean(),
  ]);

  const passwordHash = await bcrypt.hash("password123", 10);

  const specs = [
    {
      sapId: "10000000001",
      email: "admin@svkm.edu.in",
      name: "System Admin",
      adminType: "super_admin",
      organizationId: null,
      institutionId: null,
      collegeId: null,
    },
    qm && {
      sapId: "10000000002",
      email: "orgadmin.qm@svkm.edu.in",
      name: "QM Org Admin",
      adminType: "org_admin",
      organizationId: qm._id,
      institutionId: null,
      collegeId: null,
    },
    svkm && {
      sapId: "10000000003",
      email: "instadmin.svkm@svkm.edu.in",
      name: "SVKM Institute Admin",
      adminType: "institute_admin",
      organizationId: null,
      institutionId: svkm._id,
      collegeId: null,
    },
    nmims && {
      sapId: "10000000004",
      email: "instadmin.nmims@svkm.edu.in",
      name: "NMIMS Institute Admin",
      adminType: "institute_admin",
      organizationId: null,
      institutionId: nmims._id,
      collegeId: null,
    },
    djsce && {
      sapId: "10000000005",
      email: "collegeadmin.djsce@svkm.edu.in",
      name: "DJSCE College Admin",
      adminType: "college_admin",
      organizationId: null,
      institutionId: null,
      collegeId: djsce._id,
    },
    mpstme && {
      sapId: "10000000006",
      email: "collegeadmin.mpstme@svkm.edu.in",
      name: "MPSTME College Admin",
      adminType: "college_admin",
      organizationId: null,
      institutionId: null,
      collegeId: mpstme._id,
    },
  ].filter(Boolean);

  for (const spec of specs) {
    await User.findOneAndUpdate(
      { sapId: spec.sapId },
      {
        $set: {
          ...spec,
          role: "admin",
          passwordHash,
          isActive: true,
          isDeleted: false,
          deletedAt: null,
        },
      },
      { upsert: true, new: true }
    );
    console.log(`Synced ${spec.adminType}: ${spec.sapId} (${spec.name})`);
  }

  await mongoose.disconnect();
}

seedAdmins().catch((err) => {
  console.error("Failed to seed admins:", err);
  process.exit(1);
});
