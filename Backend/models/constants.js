const ACADEMIC_YEAR_REGEX = /^\d{4}-\d{2}$/;

const academicYearField = {
  type: String,
  required: true,
  trim: true,
  match: [ACADEMIC_YEAR_REGEX, "academicYear must follow YYYY-YY format (e.g. 2026-27)"],
  validate: {
    validator: function (val) {
      if (!ACADEMIC_YEAR_REGEX.test(val)) return false;
      const [startStr, endStr] = val.split("-");
      const expectedEnd = (Number(startStr) + 1) % 100;
      return Number(endStr) === expectedEnd;
    },
    message: "academicYear end must equal start + 1 (e.g. 2026-27)",
  },
};

const semesterField = {
  type: Number,
  required: true,
  min: 1,
  max: 16,
};

const PORTAL_KEYS = ["student", "faculty", "admin"];

const PORTAL_LABELS = {
  student: "Student Portal",
  faculty: "Faculty Portal",
  admin: "Admin Portal",
};

const PORTALS = PORTAL_KEYS.map((key) => ({
  key,
  label: PORTAL_LABELS[key],
}));

const PORTAL_PERMISSION_KEYS = {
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
  admin: [
    "users:read",
    "users:manage",
    "hierarchy:read",
    "hierarchy:manage",
    "rbac:manage",
    "timetable:read",
    "timetable:manage",
    "attendance:read",
    "ica:read",
    "tests:read",
  ],
};

const PORTAL_PERMISSION_KEY_SETS = Object.fromEntries(
  PORTAL_KEYS.map((portal) => [portal, new Set(PORTAL_PERMISSION_KEYS[portal])])
);

function isValidPortal(portal) {
  return typeof portal === "string" && PORTAL_KEYS.includes(portal);
}

function isPermissionAllowedInPortal(portal, permKey) {
  return Boolean(PORTAL_PERMISSION_KEY_SETS[portal]?.has(permKey));
}

/**
 * Infers target portal(s) for legacy RolePermission records created without a portal field.
 * @param {string} roleCode
 * @param {string} permKey
 * @param {string[]} [roleAllKeys]
 * @returns {string[]}
 */
function inferLegacyPortalsForRole(roleCode, permKey, roleAllKeys = []) {
  if (roleCode === "student") {
    return isPermissionAllowedInPortal("student", permKey) ? ["student"] : [];
  }
  if (roleCode === "faculty") {
    return isPermissionAllowedInPortal("faculty", permKey) ? ["faculty"] : [];
  }
  if (
    roleCode === "org_admin" ||
    roleCode === "institute_admin" ||
    roleCode === "college_admin"
  ) {
    return isPermissionAllowedInPortal("admin", permKey) ? ["admin"] : [];
  }
  if (roleCode !== "super_admin" && Array.isArray(roleAllKeys) && roleAllKeys.length > 0) {
    const covering = PORTAL_KEYS.filter((p) =>
      roleAllKeys.every((k) => isPermissionAllowedInPortal(p, k))
    );
    if (covering.length === 1) {
      return covering;
    }
  }
  return PORTAL_KEYS.filter((p) => isPermissionAllowedInPortal(p, permKey));
}

module.exports = {
  ACADEMIC_YEAR_REGEX,
  academicYearField,
  semesterField,
  PORTAL_KEYS,
  PORTAL_LABELS,
  PORTALS,
  PORTAL_PERMISSION_KEYS,
  PORTAL_PERMISSION_KEY_SETS,
  isValidPortal,
  isPermissionAllowedInPortal,
  inferLegacyPortalsForRole,
};
