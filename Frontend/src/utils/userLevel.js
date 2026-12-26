const ADMIN_LEVEL_LABELS = {
  super_admin: "Super Admin",
  org_admin: "Org Admin",
  institute_admin: "Institute Admin",
  college_admin: "College Admin",
};

/**
 * Derive a display label, tone, and tooltip describing a user's access level.
 */
export function getUserLevelMeta(user) {
  const role = user?.role || "";
  if (role === "admin") {
    const adminType = user?.adminType || "super_admin";
    const label = ADMIN_LEVEL_LABELS[adminType] || "Admin";
    return {
      key: adminType,
      label,
      tone: adminType === "super_admin" ? "navy" : "blue",
    };
  }
  if (role === "faculty") {
    const isHod = /\bhod\b/i.test(user?.designation || "");
    return {
      key: isHod ? "faculty_hod" : "faculty",
      label: isHod ? "Faculty · HOD" : "Faculty",
      tone: "green",
    };
  }
  if (role === "student") {
    return {
      key: "student",
      label: "Student",
      tone: "neutral",
    };
  }
  return {
    key: role || "user",
    label: role ? role.charAt(0).toUpperCase() + role.slice(1) : "User",
    tone: "neutral",
  };
}
