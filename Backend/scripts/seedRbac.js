const path = require("path");
const mongoose = require("mongoose");
const { Permission, Role, RolePermission, User } = require("../models");

const PERMISSIONS = [
  { resource: "attendance", action: "read", description: "View attendance records" },
  { resource: "attendance", action: "mark", description: "Mark student attendance" },
  { resource: "attendance", action: "update", description: "Update attendance records" },
  { resource: "attendance", action: "notify", description: "Send attendance notifications" },
  { resource: "ica", action: "read", description: "View ICA marks" },
  { resource: "ica", action: "write", description: "Create or update ICA marks" },
  { resource: "tests", action: "read", description: "View scheduled tests" },
  { resource: "tests", action: "create", description: "Create scheduled tests" },
  { resource: "tests", action: "publish", description: "Publish scheduled tests" },
  { resource: "tests", action: "attempt", description: "Attempt scheduled tests" },
  { resource: "questions", action: "read", description: "View question bank" },
  { resource: "questions", action: "write", description: "Create or update questions" },
  { resource: "timetable", action: "read", description: "View timetable slots" },
  { resource: "timetable", action: "manage", description: "Manage timetable slots" },
  { resource: "notifications", action: "read", description: "View notifications" },
  { resource: "notifications", action: "update", description: "Update notification status" },
  { resource: "users", action: "read", description: "View users" },
  { resource: "users", action: "manage", description: "Create, update, or delete users" },
  { resource: "hierarchy", action: "read", description: "View organizational hierarchy" },
  { resource: "hierarchy", action: "manage", description: "Manage organizational hierarchy" },
  { resource: "rbac", action: "manage", description: "Manage roles and permissions" },
];

const ROLES = [
  { code: "student", name: "Student", description: "Student user" },
  { code: "faculty", name: "Faculty", description: "Faculty member" },
  { code: "super_admin", name: "Super Admin", description: "System-wide administrator" },
  { code: "org_admin", name: "Organization Admin", description: "Organization-level administrator" },
  { code: "institute_admin", name: "Institute Admin", description: "Institute-level administrator" },
  { code: "college_admin", name: "College Admin", description: "College-level administrator" },
];

const ADMIN_PERMISSIONS = [
  "users:read",
  "users:manage",
  "hierarchy:read",
  "hierarchy:manage",
  "timetable:read",
  "timetable:manage",
  "attendance:read",
  "ica:read",
  "tests:read",
];

const ROLE_PERMISSION_KEYS = {
  student: [
    "attendance:read",
    "ica:read",
    "tests:read",
    "tests:attempt",
    "timetable:read",
    "notifications:read",
    "notifications:update",
  ],
  faculty: [
    "attendance:read",
    "attendance:mark",
    "attendance:update",
    "attendance:notify",
    "ica:read",
    "ica:write",
    "tests:read",
    "tests:create",
    "tests:publish",
    "questions:read",
    "questions:write",
    "timetable:read",
    "notifications:read",
    "notifications:update",
  ],
  super_admin: PERMISSIONS.map((p) => `${p.resource}:${p.action}`),
  org_admin: ADMIN_PERMISSIONS,
  institute_admin: ADMIN_PERMISSIONS,
  college_admin: ADMIN_PERMISSIONS,
};

async function seedRbac() {
  const permissionMap = new Map();

  for (const spec of PERMISSIONS) {
    const key = `${spec.resource}:${spec.action}`;
    const perm = await Permission.findOneAndUpdate(
      { key },
      {
        $set: { resource: spec.resource, action: spec.action, key },
        $setOnInsert: { description: spec.description, isActive: true },
      },
      { upsert: true, returnDocument: "after" }
    );
    permissionMap.set(key, perm._id);
  }

  const roleMap = new Map();

  for (const spec of ROLES) {
    const role = await Role.findOneAndUpdate(
      { code: spec.code },
      {
        $set: { isSystem: true, isDeleted: false },
        $setOnInsert: {
          code: spec.code,
          name: spec.name,
          description: spec.description,
          isActive: true,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    roleMap.set(spec.code, role._id);
  }

  const rpOps = [];
  for (const [roleCode, permKeys] of Object.entries(ROLE_PERMISSION_KEYS)) {
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    for (const key of permKeys) {
      const permissionId = permissionMap.get(key);
      if (!permissionId) continue;
      rpOps.push({
        updateOne: {
          filter: { roleId, permissionId },
          update: { $setOnInsert: { roleId, permissionId, grantedBy: null } },
          upsert: true,
        },
      });
    }
  }

  if (rpOps.length > 0) {
    await RolePermission.bulkWrite(rpOps);
  }

  const usersWithoutRole = await User.find({
    $or: [{ roleId: null }, { roleId: { $exists: false } }],
  })
    .select("_id role adminType")
    .lean();

  const userOps = [];
  for (const user of usersWithoutRole) {
    const roleCode = user.role === "admin" ? user.adminType || "super_admin" : user.role;
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    userOps.push({
      updateOne: {
        filter: { _id: user._id },
        update: { $set: { roleId } },
      },
    });
  }

  if (userOps.length > 0) {
    await User.bulkWrite(userOps);
  }

  return {
    permissions: permissionMap.size,
    roles: roleMap.size,
    rolePermissions: rpOps.length,
    usersBackfilled: userOps.length,
  };
}

if (require.main === module) {
  require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

  (async () => {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing in .env");
    }
    await mongoose.connect(process.env.MONGO_URI, { dbName: "SVKM" });
    try {
      const summary = await seedRbac();
      console.log("RBAC seed complete:", summary);
    } finally {
      await mongoose.connection.close();
    }
  })().catch((err) => {
    console.error("RBAC seed failed:", err);
    process.exit(1);
  });
}

module.exports = seedRbac;
