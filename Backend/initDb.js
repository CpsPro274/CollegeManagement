const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const models = require("./models");

async function main() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is missing in .env");
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
  console.log("Connected to SVKM MongoDB");

  await Promise.all(Object.values(models).map((model) => model.syncIndexes()));
  console.log(`All ${Object.keys(models).length} collections and indexes synced in SVKM`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Failed to initialize DB:", err);
  process.exit(1);
});
