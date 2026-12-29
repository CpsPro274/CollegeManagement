const { isValidPortal } = require("../models/constants");

function hasPermission(perms, key) {
  if (!perms || !key) return false;
  if (perms instanceof Set) return perms.has(key);
  if (Array.isArray(perms)) return perms.includes(key);
  return false;
}

function getScopedPermissions(user, portal) {
  if (!user) return null;
  if (!portal) return user.permissions;
  if (!isValidPortal(portal)) return null;
  return user.portalPermissions?.[portal] || null;
}

function hasPortalAccess(user, portal) {
  if (!user || !isValidPortal(portal)) return false;
  const perms = user.portalPermissions?.[portal];
  if (perms instanceof Set) return perms.size > 0;
  if (Array.isArray(perms)) return perms.length > 0;
  return false;
}

/**
 * Express middleware requiring access (at least one permission) in the given portal.
 * @param {"student"|"faculty"|"admin"} portal
 */
function requirePortal(portal) {
  return (req, res, next) => {
    if (!hasPortalAccess(req.user, portal)) {
      return res.status(403).json({
        message: `Forbidden: no access to ${portal} portal`,
      });
    }
    return next();
  };
}

/**
 * Express middleware requiring a single permission key, optionally scoped to a specific portal.
 * @param {string} key
 * @param {"student"|"faculty"|"admin"} [portal]
 */
function requirePermission(key, portal) {
  return (req, res, next) => {
    const perms = getScopedPermissions(req.user, portal);
    if (!hasPermission(perms, key)) {
      return res.status(403).json({
        message: portal
          ? `Forbidden: missing permission ${key} in ${portal} portal`
          : `Forbidden: missing permission ${key}`,
      });
    }
    return next();
  };
}

/**
 * Express middleware requiring at least one of the given permission keys, optionally scoped to a portal.
 * @param {string[]} keys
 * @param {"student"|"faculty"|"admin"} [portal]
 */
function requireAnyPermission(keys, portal) {
  const list = Array.isArray(keys) ? keys : [keys];
  return (req, res, next) => {
    const perms = getScopedPermissions(req.user, portal);
    if (!list.some((k) => hasPermission(perms, k))) {
      return res.status(403).json({
        message: portal
          ? `Forbidden: missing permission ${list.join(" or ")} in ${portal} portal`
          : `Forbidden: missing permission ${list.join(" or ")}`,
      });
    }
    return next();
  };
}

module.exports = {
  requirePortal,
  requirePermission,
  requireAnyPermission,
  hasPortalAccess,
  hasPermission,
};
