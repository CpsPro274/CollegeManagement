/**
 * Derive a display label, tone, and tooltip describing a user's access level.
 */
export function getUserLevelMeta(user) {
  const role = user?.role || "";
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
