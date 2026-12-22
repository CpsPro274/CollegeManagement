const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { Organization, Institution, College } = require("./models");

async function migrate() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  console.log("Connected to SVKM MongoDB");

  // 1. Ensure QM organization exists
  const qm = await Organization.findOneAndUpdate(
    { organizationCode: "QM" },
    {
      $setOnInsert: {
        organizationCode: "QM",
        name: "QM",
        isDeleted: false,
        deletedAt: null,
      },
    },
    { new: true, upsert: true }
  );
  console.log(`Organization ready: ${qm.organizationCode} (${qm._id})`);

  // 2. Link SVKM (and any institution missing organizationId) to QM
  const backfillRes = await Institution.updateMany(
    { $or: [{ organizationId: { $exists: false } }, { organizationId: null }] },
    { $set: { organizationId: qm._id } }
  );
  console.log(`Backfilled organizationId on ${backfillRes.modifiedCount} institution(s)`);

  const svkm = await Institution.findOneAndUpdate(
    { institutionCode: "SVKM" },
    {
      $set: { organizationId: qm._id },
      $setOnInsert: {
        institutionCode: "SVKM",
        name: "Shri Vile Parle Kelavani Mandal",
        isDeleted: false,
        deletedAt: null,
      },
    },
    { new: true, upsert: true }
  );
  console.log(`Institution ready: ${svkm.institutionCode} (${svkm._id})`);

  // 3. Ensure NMIMS institution exists under QM
  const nmims = await Institution.findOneAndUpdate(
    { institutionCode: "NMIMS" },
    {
      $set: { organizationId: qm._id },
      $setOnInsert: {
        institutionCode: "NMIMS",
        name: "Narsee Monjee Institute of Management Studies",
        isDeleted: false,
        deletedAt: null,
      },
    },
    { new: true, upsert: true }
  );
  console.log(`Institution ready: ${nmims.institutionCode} (${nmims._id})`);

  // 4. Keep DJSCE under SVKM, move MPSTME under NMIMS
  const djsceRes = await College.updateOne(
    { collegeCode: "DJSCE" },
    { $set: { institutionId: svkm._id } }
  );
  const mpstmeRes = await College.updateOne(
    { collegeCode: "MPSTME" },
    { $set: { institutionId: nmims._id } }
  );
  console.log(
    `College links updated: DJSCE -> SVKM (matched ${djsceRes.matchedCount}, modified ${djsceRes.modifiedCount}), MPSTME -> NMIMS (matched ${mpstmeRes.matchedCount}, modified ${mpstmeRes.modifiedCount})`
  );

  // 5. Sync indexes for affected collections
  await Promise.all([
    Organization.syncIndexes(),
    Institution.syncIndexes(),
    College.syncIndexes(),
  ]);
  console.log("Indexes synced for Organization, Institution, College");

  await mongoose.disconnect();
  console.log("Migration complete.");
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
