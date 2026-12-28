function hasPermission(perms, key) {
  if (!perms || !key) return false;
  if (perms instanceof Set) return perms.has(key);
  if (Array.isArray(perms)) return perms.includes(key);
  return false;
}

/**
 * Express middleware requiring a single permission key on req.user.permissions.
 * @param {string} key
 */
function requirePermission(key) {
  return (req, res, next) => {
    if (!hasPermission(req.user?.permissions, key)) {
      return res.status(403).json({
        message: `Forbidden: missing permission ${key}`,
      });
    }
    return next();
  };
}

/**
 * Express middleware requiring at least one of the given permission keys on req.user.permissions.
 * @param {string[]} keys
 */
function requireAnyPermission(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  return (req, res, next) => {
    const perms = req.user?.permissions;
    if (!list.some((k) => hasPermission(perms, k))) {
      return res.status(403).json({
        message: `Forbidden: missing permission ${list.join(" or ")}`,
      });
    }
    return next();
  };
}

module.exports = {
  requirePermission,
  requireAnyPermission,
};
