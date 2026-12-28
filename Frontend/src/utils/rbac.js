const ROLE_DEFAULT_PERMISSIONS = {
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
  admin_sub: [
    "users:read",
    "users:manage",
    "hierarchy:read",
    "hierarchy:manage",
    "timetable:read",
    "timetable:manage",
    "attendance:read",
    "ica:read",
    "tests:read",
  ],
};

function getEffectivePermissions(user) {
  if (!user) return null;
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  if (user.role === "admin") {
    if ((user.adminType || "super_admin") === "super_admin") {
      return "*";
    }
    return ROLE_DEFAULT_PERMISSIONS.admin_sub;
  }
  return ROLE_DEFAULT_PERMISSIONS[user.role] || [];
}

/**
 * Check whether a user has a specific permission key.
 * Falls back to role defaults when user.permissions is not yet populated.
 */
export function can(user, permission) {
  if (!user || !permission) return false;
  const perms = getEffectivePermissions(user);
  if (perms === "*") return true;
  return Array.isArray(perms) && perms.includes(permission);
}

/**
 * Check whether a user has at least one of the given permission keys.
 */
export function canAny(user, permissions) {
  if (!user || !Array.isArray(permissions) || permissions.length === 0) return false;
  const perms = getEffectivePermissions(user);
  if (perms === "*") return true;
  return Array.isArray(perms) && permissions.some((p) => perms.includes(p));
}

/**
 * Declarative permission gate component.
 */
export function Can({ user, permission, anyOf, fallback = null, children }) {
  const allowed = permission
    ? can(user, permission)
    : Array.isArray(anyOf)
      ? canAny(user, anyOf)
      : false;
  return allowed ? children : fallback;
}
