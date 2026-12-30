const express = require("express");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const {
  Organization,
  Institution,
  College,
  User,
  Programme,
  Subject,
  SubjectOffering,
  SubjectAllocation,
  StudentAcademicRecord,
  StudentEnrollment,
  AttendanceSession,
  Ica,
  TimetableSlot,
} = require("../models");
const { requireAuth } = require("../middleware/auth");
const { requirePortal, requirePermission, requireAnyPermission } = require("../middleware/rbac");
const { resolveAdminScope } = require("../middleware/adminScope");
const { emitToUsers } = require("../utils/sseBus");
const { logger } = require("../utils/logger");

const router = express.Router();

const ALLOWED_ROLES = new Set(["student", "faculty", "admin"]);
const SENSITIVE_USER_FIELDS = [
  "passwordHash",
  "resetOtpHash",
  "resetOtpExpiresAt",
  "resetOtpVerified",
  "resetOtpAttempts",
  "resetTokenHash",
  "resetTokenExpiresAt",
  "tokenVersion",
];
const USER_SAFE_PROJECTION = SENSITIVE_USER_FIELDS.map((f) => `-${f}`).join(" ");

const USER_ALLOWED_FIELDS = [
  "sapId",
  "email",
  "role",
  "adminType",
  "organizationId",
  "institutionId",
  "name",
  "phone",
  "address",
  "programmeId",
  "collegeId",
  "designation",
  "isActive",
];

const ORGANIZATION_ALLOWED_FIELDS = ["organizationCode", "name"];
const INSTITUTION_ALLOWED_FIELDS = ["institutionCode", "name", "organizationId"];
const COLLEGE_ALLOWED_FIELDS = ["collegeCode", "name", "institutionId"];
const PROGRAMME_ALLOWED_FIELDS = ["programmeCode", "name", "hodId", "collegeId", "level", "deliveryMode", "credits"];
const SUBJECT_ALLOWED_FIELDS = [
  "subjectCode",
  "syllabusYear",
  "name",
  "credits",
  "isElective",
  "hasTheory",
  "hasLab",
];
const OFFERING_ALLOWED_FIELDS = [
  "subjectId",
  "programmeId",
  "academicYear",
  "semester",
  "semesterStartDate",
  "semesterEndDate",
  "isActive",
];
const ALLOCATION_ALLOWED_FIELDS = [
  "teacherId",
  "subjectId",
  "programmeId",
  "semester",
  "division",
  "batch",
  "type",
  "academicYear",
];
const ACADEMIC_RECORD_ALLOWED_FIELDS = [
  "studentId",
  "programmeId",
  "academicYear",
  "semester",
  "division",
  "batch",
  "status",
];
const ENROLLMENT_ALLOWED_FIELDS = [
  "studentId",
  "subjectId",
  "programmeId",
  "academicYear",
  "semester",
  "division",
  "batch",
  "enrollmentType",
  "enrolledAt",
];
const ATTENDANCE_ALLOWED_FIELDS = [
  "subjectId",
  "teacherId",
  "markedBy",
  "programmeId",
  "academicYear",
  "semester",
  "division",
  "batch",
  "type",
  "hours",
  "isExtra",
  "startTime",
  "endTime",
  "records",
];
const ICA_ALLOWED_FIELDS = [
  "studentId",
  "subjectId",
  "programmeId",
  "teacherId",
  "examType",
  "academicYear",
  "semester",
  "maxMarks",
  "marksAwarded",
  "status",
];

router.use(requireAuth, requirePortal("admin"), resolveAdminScope);

function getScopeFilter(scope, key) {
  if (!scope || scope.isSuper) return {};
  switch (key) {
    case "/organizations":
    case "organizations":
      return scope.organizationId ? { _id: scope.organizationId } : { _id: null };
    case "/institutions":
    case "institutions":
      return { _id: { $in: scope.institutionIds || [] } };
    case "/colleges":
    case "colleges":
      return { _id: { $in: scope.collegeIds || [] } };
    case "/programmes":
    case "programmes":
      return { _id: { $in: scope.programmeIds || [] } };
    case "/offerings":
    case "offerings":
    case "/allocations":
    case "allocations":
    case "/academic-records":
    case "academicRecords":
    case "/enrollments":
    case "enrollments":
    case "/attendance":
    case "attendance":
    case "/ica":
    case "ica":
      return { programmeId: { $in: scope.programmeIds || [] } };
    case "/users":
    case "users":
      return {
        $or: [
          { programmeId: { $in: scope.programmeIds || [] } },
          { collegeId: { $in: scope.collegeIds || [] } },
          ...(scope.institutionIds?.length ? [{ institutionId: { $in: scope.institutionIds } }] : []),
          ...(scope.organizationId && scope.type === "org_admin"
            ? [{ organizationId: scope.organizationId }]
            : []),
        ],
      };
    default:
      return {};
  }
}

function isUserInScope(scope, userDoc) {
  if (!scope || scope.isSuper) return true;
  if (!userDoc) return false;
  const inSet = (arr, id) => Boolean(id && Array.isArray(arr) && arr.includes(String(id)));
  if (inSet(scope.programmeIds, userDoc.programmeId)) return true;
  if (inSet(scope.collegeIds, userDoc.collegeId)) return true;
  if (scope.institutionIds?.length && inSet(scope.institutionIds, userDoc.institutionId)) return true;
  if (scope.organizationId && scope.type === "org_admin" && userDoc.organizationId) {
    return String(userDoc.organizationId) === String(scope.organizationId);
  }
  return false;
}

function assertWriteScope(scope, path, target = {}) {
  if (!scope || scope.isSuper) return;
  if (scope.type === "scoped_user") {
    throw httpError(403, "Admin write scope is not configured for your account");
  }
  const inSet = (arr, id) => Boolean(id && Array.isArray(arr) && arr.includes(String(id)));

  if (path === "/organizations") {
    throw httpError(403, "Only Super Admin can modify organizations");
  }
  if (path === "/institutions") {
    if (scope.type !== "org_admin") {
      throw httpError(403, "Only Super Admin or Org Admin can modify institutions");
    }
    const orgId = target.organizationId;
    if (orgId && String(orgId) !== String(scope.organizationId)) {
      throw httpError(403, "Institution is outside your organization scope");
    }
    return;
  }
  if (path === "/colleges") {
    if (scope.type === "college_admin") {
      throw httpError(403, "College Admin cannot create or delete colleges");
    }
    if (target.institutionId && !inSet(scope.institutionIds, target.institutionId)) {
      throw httpError(403, "College is outside your scope");
    }
    if (target._id && !inSet(scope.collegeIds, target._id)) {
      throw httpError(403, "College is outside your scope");
    }
    return;
  }
  if (path === "/programmes") {
    const colId = target.collegeId;
    if (colId && !inSet(scope.collegeIds, colId)) {
      throw httpError(403, "Programme is outside your college scope");
    }
    if (target._id && !inSet(scope.programmeIds, target._id)) {
      throw httpError(403, "Programme is outside your scope");
    }
    return;
  }
  if (
    [
      "/offerings",
      "/allocations",
      "/academic-records",
      "/enrollments",
      "/attendance",
      "/ica",
    ].includes(path)
  ) {
    if (target.programmeId && !inSet(scope.programmeIds, target.programmeId)) {
      throw httpError(403, "Record is outside your programme scope");
    }
  }
}

function isValidObjectId(id) {
  return typeof id === "string"
    ? mongoose.Types.ObjectId.isValid(id)
    : id instanceof mongoose.Types.ObjectId;
}

function deletedFilter(includeDeleted) {
  return includeDeleted === "true" ? { isDeleted: true  } : { isDeleted: { $ne: true } };
}

function pickFields(source, allowedFields) {
  const out = {};
  if (!source || typeof source !== "object") return out;
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(source, field) && source[field] !== undefined) {
      out[field] = source[field];
    }
  }
  return out;
}

function normalizeOptionalRef(value) {
  return value === "" ? null : value;
}

function sanitizeUser(doc) {
  if (!doc) return doc;
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  for (const field of SENSITIVE_USER_FIELDS) {
    delete obj[field];
  }
  return obj;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function handleError(res, err, fallbackMsg) {
  if (err?.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ message: err.message });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ message: "Duplicate record already exists", details: err.keyValue });
  }
  if (err?.name === "ValidationError" || err?.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  logger.error(fallbackMsg, { error: err });
  return res.status(500).json({ message: fallbackMsg });
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function parseCursorLimit(query, defaultLimit = 200, maxLimit = 1000) {
  let limit = defaultLimit;
  if (query.limit !== undefined && query.limit !== "") {
    const rawLimit = String(query.limit).trim();
    if (!/^\d+$/.test(rawLimit)) {
      return { error: "limit must be a positive integer" };
    }
    const parsedLimit = Number(rawLimit);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
      return { error: "limit must be a positive integer" };
    }
    limit = Math.min(parsedLimit, maxLimit);
  }

  const cursor = typeof query.cursor === "string" ? query.cursor.trim() : "";
  return { limit, cursor };
}

function ensureDeterministicSort(sort) {
  if (sort && Object.prototype.hasOwnProperty.call(sort, "_id")) return sort;
  return { ...(sort || {}), _id: 1 };
}

function encodeCursor(doc, sort) {
  const payload = {};
  for (const key of Object.keys(sort)) {
    payload[key] = doc[key] ?? null;
  }
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(rawCursor, sort, Model) {
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8"));
  } catch {
    throw httpError(400, "Invalid pagination cursor");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw httpError(400, "Invalid pagination cursor");
  }
  if (!isValidObjectId(parsed._id)) {
    throw httpError(400, "Invalid pagination cursor");
  }
  const values = { _id: new mongoose.Types.ObjectId(parsed._id) };
  for (const key of Object.keys(sort)) {
    if (key === "_id") continue;
    const rawVal = parsed[key] ?? null;
    if (
      rawVal !== null &&
      Model?.schema?.path(key)?.instance === "Date" &&
      typeof rawVal === "string" &&
      ISO_DATE_RE.test(rawVal)
    ) {
      values[key] = new Date(rawVal);
    } else {
      values[key] = rawVal;
    }
  }
  return values;
}

function buildCursorFilter(sort, cursorValues) {
  const orBranches = [];
  const eqPrefix = [];
  for (const [key, dir] of Object.entries(sort)) {
    const val = cursorValues[key] ?? null;
    if (val === null) {
      // MongoDB $gt: null only matches BSON null; $ne: null matches non-null values that sort after null.
      if (dir !== -1) {
        const cmp = { [key]: { $ne: null } };
        orBranches.push(eqPrefix.length ? { $and: [...eqPrefix, cmp] } : cmp);
      }
      eqPrefix.push({ [key]: null });
    } else {
      const cmp = { [key]: { [dir === -1 ? "$lt" : "$gt"]: val } };
      orBranches.push(eqPrefix.length ? { $and: [...eqPrefix, cmp] } : cmp);
      eqPrefix.push({ [key]: val });
    }
  }
  if (orBranches.length === 0) return null;
  return orBranches.length === 1 ? orBranches[0] : { $or: orBranches };
}

function normalizeBatchValue(batch, type) {
  if (batch === undefined) return undefined;
  if (batch === null || batch === "") return null;
  if (typeof batch === "string") {
    const trimmed = batch.trim().toUpperCase();
    if (!trimmed || (type === "Theory" && trimmed === "ALL")) {
      return null;
    }
    return trimmed;
  }
  return batch;
}

function normalizeAttendanceRecords(records) {
  if (!Array.isArray(records)) return records;
  return records.map((rec) => {
    if (!rec || typeof rec !== "object") return rec;
    const rawStudentId =
      rec.studentId && typeof rec.studentId === "object" && rec.studentId._id
        ? rec.studentId._id
        : rec.studentId;
    return {
      studentId: rawStudentId,
      isPresent: rec.isPresent,
    };
  });
}

async function assertActiveRef(Model, id, label, extraFilter = {}) {
  if (!isValidObjectId(id)) {
    throw httpError(400, `Invalid ${label} id`);
  }
  const doc = await Model.findOne({ _id: id, isDeleted: { $ne: true }, ...extraFilter }).lean();
  if (!doc) {
    throw httpError(400, `${label} not found or deleted`);
  }
  return doc;
}

function sameId(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return String(a) === String(b);
}

async function softDeleteById(Model, id, extraSet = {}, projection = null) {
  let q = Model.findByIdAndUpdate(
    id,
    { $set: { isDeleted: true, deletedAt: new Date(), ...extraSet } },
    { new: true }
  );
  if (projection) q = q.select(projection);
  return q;
}

async function restoreById(Model, id, extraSet = {}, projection = null) {
  let q = Model.findByIdAndUpdate(
    id,
    { $set: { isDeleted: false, deletedAt: null, ...extraSet } },
    { new: true }
  );
  if (projection) q = q.select(projection);
  return q;
}

function registerStandardCrud({
  path,
  Model,
  label,
  allowedFields,
  populate = [],
  sort = { createdAt: -1 },
  softDeleteExtra = {},
  restoreExtra = {},
  limit = 60,
  maxLimit = 1000,
  beforeCreate = null,
  beforeUpdate = null,
  transformItem = null,
  readPermission = "hierarchy:read",
  writePermission = "hierarchy:manage",
}) {
  const readGuard = requireAnyPermission([readPermission, writePermission], "admin");
  const writeGuard = requirePermission(writePermission, "admin");

  router.get(path, readGuard, async (req, res) => {
    try {
      const { limit: pageLimit, cursor, error: limitError } = parseCursorLimit(req.query, limit, maxLimit);
      if (limitError) {
        return res.status(400).json({ message: limitError });
      }
      const effectiveSort = ensureDeterministicSort(sort);
      const filter = {
        ...deletedFilter(req.query.includeDeleted),
        ...getScopeFilter(req.adminScope, path),
      };
      console.log(filter);
      const cursorFilter = cursor
        ? buildCursorFilter(effectiveSort, decodeCursor(cursor, effectiveSort, Model))
        : null;
      const queryFilter = cursorFilter ? { $and: [filter, cursorFilter] } : filter;
      console.log(queryFilter);
      let q = Model.find(queryFilter).sort(effectiveSort).limit(pageLimit + 1);
      for (const pop of populate) q = q.populate(pop);
      const [total, rawDocs] = await Promise.all([
        Model.countDocuments(filter),
        q.lean(),
      ]);
      const hasMore = rawDocs.length > pageLimit;
      const items = hasMore ? rawDocs.slice(0, pageLimit) : rawDocs;
      const nextCursor = hasMore ? encodeCursor(items[items.length - 1], effectiveSort) : null;
      const mappedItems = transformItem ? items.map(transformItem) : items;
      return res.json({
        items: mappedItems,
        total,
        limit: pageLimit,
        hasMore,
        nextCursor,
      });
    } catch (err) {
      return handleError(res, err, `Failed to load ${label}`);
    }
  });

  router.post(path, writeGuard, async (req, res) => {
    try {
      let payload = pickFields(req.body || {}, allowedFields);
      assertWriteScope(req.adminScope, path, payload);
      if (beforeCreate) {
        payload = await beforeCreate(payload, req);
      }
      assertWriteScope(req.adminScope, path, payload);
      const doc = await Model.create(payload);
      logger.audit(`admin.${label.toLowerCase()}.create`, req, { targetId: String(doc._id) });
      return res.status(201).json({ item: doc });
    } catch (err) {
      return handleError(res, err, `Failed to create ${label}`);
    }
  });

  router.patch(`${path}/:id`, writeGuard, async (req, res) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: `Invalid ${label} id` });
      }
      const doc = await Model.findById(req.params.id);
      if (!doc) return res.status(404).json({ message: `${label} not found` });
      assertWriteScope(req.adminScope, path, doc);
      let payload = pickFields(req.body || {}, allowedFields);
      assertWriteScope(req.adminScope, path, payload);
      if (beforeUpdate) {
        payload = await beforeUpdate(payload, doc, req);
      }
      for (const [key, val] of Object.entries(payload)) {
        doc[key] = val;
      }
      await doc.save();
      logger.audit(`admin.${label.toLowerCase()}.update`, req, {
        targetId: String(doc._id),
        updatedFields: Object.keys(payload),
      });
      return res.json({ item: doc });
    } catch (err) {
      return handleError(res, err, `Failed to update ${label}`);
    }
  });

  router.delete(`${path}/:id`, writeGuard, async (req, res) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: `Invalid ${label} id` });
      }
      const existing = await Model.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: `${label} not found` });
      assertWriteScope(req.adminScope, path, existing);
      const doc = await softDeleteById(Model, req.params.id, softDeleteExtra);
      logger.audit(`admin.${label.toLowerCase()}.soft_delete`, req, { targetId: req.params.id });
      return res.json({ item: doc, message: `${label} soft-deleted` });
    } catch (err) {
      return handleError(res, err, `Failed to soft-delete ${label}`);
    }
  });

  router.post(`${path}/:id/restore`, writeGuard, async (req, res) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: `Invalid ${label} id` });
      }
      const existing = await Model.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: `${label} not found` });
      assertWriteScope(req.adminScope, path, existing);
      const doc = await restoreById(Model, req.params.id, restoreExtra);
      logger.audit(`admin.${label.toLowerCase()}.restore`, req, { targetId: req.params.id });
      return res.json({ item: doc, message: `${label} restored` });
    } catch (err) {
      return handleError(res, err, `Failed to restore ${label}`);
    }
  });
}

// GET /api/admin/overview
router.get(
  "/overview",
  requireAnyPermission(
    [
      "hierarchy:read",
      "hierarchy:manage",
      "users:read",
      "users:manage",
      "attendance:read",
      "ica:read",
      "tests:read",
      "timetable:read",
      "timetable:manage",
      "rbac:manage",
    ],
    "admin"
  ),
  async (req, res) => {
  try {
    const models = [
      ["organizations", Organization],
      ["institutions", Institution],
      ["colleges", College],
      ["users", User],
      ["programmes", Programme],
      ["subjects", Subject],
      ["offerings", SubjectOffering],
      ["allocations", SubjectAllocation],
      ["academicRecords", StudentAcademicRecord],
      ["enrollments", StudentEnrollment],
      ["attendance", AttendanceSession],
      ["ica", Ica],
    ];

    const counts = {};
    await Promise.all(
      models.map(async ([key, Model]) => {
        const scopeFilter = getScopeFilter(req.adminScope, key);
        const [active, deleted] = await Promise.all([
          Model.countDocuments({ isDeleted: { $ne: true }, ...scopeFilter }),
          Model.countDocuments({ isDeleted: true, ...scopeFilter }),
        ]);
        counts[key] = { active, deleted };
      })
    );

    return res.json({ counts });
  } catch (err) {
    return handleError(res, err, "Failed to load admin overview");
  }
});

// USERS (custom password hashing + strict allowlist + safe projection)
router.get("/users", requireAnyPermission(["users:read", "users:manage"], "admin"), async (req, res) => {
  try {
    const { limit: pageLimit, cursor, error: limitError } = parseCursorLimit(req.query, 60, 1000);
    if (limitError) {
      return res.status(400).json({ message: limitError });
    }

    const effectiveSort = ensureDeterministicSort({ role: 1, sapId: 1 });
    const filter = {
      ...deletedFilter(req.query.includeDeleted),
      ...getScopeFilter(req.adminScope, "users"),
    };
    if (req.query.role !== undefined && req.query.role !== "") {
      if (typeof req.query.role !== "string" || !ALLOWED_ROLES.has(req.query.role)) {
        return res.status(400).json({ message: "Invalid role filter" });
      }
      filter.role = req.query.role;
    }

    const cursorFilter = cursor
      ? buildCursorFilter(effectiveSort, decodeCursor(cursor, effectiveSort, User))
      : null;
    const queryFilter = cursorFilter ? { $and: [filter, cursorFilter] } : filter;

    const [total, rawDocs] = await Promise.all([
      User.countDocuments(filter),
      User.find(queryFilter)
        .select(USER_SAFE_PROJECTION)
        .populate("programmeId", "programmeCode name isDeleted collegeId")
        .populate("collegeId", "collegeCode name isDeleted")
        .sort(effectiveSort)
        .limit(pageLimit + 1)
        .lean(),
    ]);

    const hasMore = rawDocs.length > pageLimit;
    const rawItems = hasMore ? rawDocs.slice(0, pageLimit) : rawDocs;
    const nextCursor = hasMore ? encodeCursor(rawItems[rawItems.length - 1], effectiveSort) : null;

    return res.json({
      items: rawItems.map(sanitizeUser),
      total,
      limit: pageLimit,
      hasMore,
      nextCursor,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load users");
  }
});

router.post("/users", requirePermission("users:manage", "admin"), async (req, res) => {
  try {
    const body = req.body || {};
    const { password } = body;
    if (typeof password !== "string" || password.trim().length < 6) {
      return res
        .status(400)
        .json({ message: "Password (min 6 non-whitespace chars) is required" });
    }

    const payload = pickFields(body, USER_ALLOWED_FIELDS);
    for (const refKey of [
      "programmeId",
      "collegeId",
      "organizationId",
      "institutionId",
      "adminType",
      "designation",
      "phone",
      "address",
    ]) {
      if (Object.prototype.hasOwnProperty.call(payload, refKey)) {
        payload[refKey] = normalizeOptionalRef(payload[refKey]);
      }
    }

    if (!req.adminScope.isSuper) {
      if (req.adminScope.type === "scoped_user") {
        return res.status(403).json({ message: "Admin write scope is not configured for your account" });
      }
      if (payload.role === "admin") {
        return res.status(403).json({ message: "Only Super Admin can create admin users" });
      }
      payload.adminType = null;
      payload.organizationId = null;
      payload.institutionId = null;
      if (payload.programmeId && !req.adminScope.programmeIds.includes(String(payload.programmeId))) {
        return res.status(403).json({ message: "User programme is outside your scope" });
      }
      if (payload.collegeId && !req.adminScope.collegeIds.includes(String(payload.collegeId))) {
        return res.status(403).json({ message: "User college is outside your scope" });
      }
    }

    if (payload.programmeId) {
      const prog = await assertActiveRef(Programme, payload.programmeId, "Programme");
      if (payload.collegeId && !sameId(payload.collegeId, prog.collegeId)) {
        return res
          .status(400)
          .json({ message: "collegeId does not match the selected programme's college" });
      }
      if (!payload.collegeId && prog.collegeId) {
        payload.collegeId = prog.collegeId;
      }
    } else if (payload.collegeId) {
      await assertActiveRef(College, payload.collegeId, "College");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const doc = await User.create({
      ...payload,
      passwordHash,
      programmeId: payload.programmeId || null,
      collegeId: payload.collegeId || null,
      designation: payload.role === "faculty" ? payload.designation : null,
    });
    logger.audit("admin.user.create", req, {
      targetUserId: String(doc._id),
      targetSapId: doc.sapId,
      targetRole: doc.role,
    });
    return res.status(201).json({ item: sanitizeUser(doc) });
  } catch (err) {
    return handleError(res, err, "Failed to create user");
  }
});

router.patch("/users/:id", requirePermission("users:manage", "admin"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid User id" });
    }
    const doc = await User.findById(req.params.id);
    if (!doc) return res.status(404).json({ message: "User not found" });

    const body = req.body || {};
    const { password } = body;
    if (password !== undefined && password !== "") {
      if (typeof password !== "string" || password.trim().length < 6) {
        return res
          .status(400)
          .json({ message: "Password must be at least 6 non-whitespace characters" });
      }
    }

    const payload = pickFields(body, USER_ALLOWED_FIELDS);
    for (const refKey of [
      "programmeId",
      "collegeId",
      "organizationId",
      "institutionId",
      "adminType",
      "designation",
      "phone",
      "address",
    ]) {
      if (Object.prototype.hasOwnProperty.call(payload, refKey)) {
        payload[refKey] = normalizeOptionalRef(payload[refKey]);
      }
    }

    if (!req.adminScope.isSuper) {
      if (req.adminScope.type === "scoped_user") {
        return res.status(403).json({ message: "Admin write scope is not configured for your account" });
      }
      if (doc.role === "admin" || payload.role === "admin") {
        return res.status(403).json({ message: "Only Super Admin can modify admin users" });
      }
      if (!isUserInScope(req.adminScope, doc)) {
        return res.status(403).json({ message: "User is outside your scope" });
      }
      delete payload.adminType;
      delete payload.organizationId;
      delete payload.institutionId;
      const targetProg = payload.programmeId !== undefined ? payload.programmeId : doc.programmeId;
      const targetCol = payload.collegeId !== undefined ? payload.collegeId : doc.collegeId;
      if (
        (targetProg && !req.adminScope.programmeIds.includes(String(targetProg))) ||
        (targetCol && !req.adminScope.collegeIds.includes(String(targetCol)))
      ) {
        return res.status(403).json({ message: "User is outside your scope" });
      }
    }

    const programmeChanged =
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId);
    const collegeChanged =
      Object.prototype.hasOwnProperty.call(payload, "collegeId") &&
      !sameId(payload.collegeId, doc.collegeId);

    if (programmeChanged) {
      if (payload.programmeId) {
        const prog = await assertActiveRef(Programme, payload.programmeId, "Programme");
        if (collegeChanged && payload.collegeId && !sameId(payload.collegeId, prog.collegeId)) {
          return res
            .status(400)
            .json({ message: "collegeId does not match the selected programme's college" });
        }
        payload.collegeId = prog.collegeId || null;
      }
    } else if (collegeChanged && payload.collegeId) {
      await assertActiveRef(College, payload.collegeId, "College");
      if (doc.programmeId) {
        const currentProg = await Programme.findById(doc.programmeId).lean();
        if (currentProg && currentProg.collegeId && !sameId(payload.collegeId, currentProg.collegeId)) {
          return res
            .status(400)
            .json({ message: "collegeId does not match the user's programme college" });
        }
      }
    }

    for (const [key, val] of Object.entries(payload)) {
      doc[key] = val;
    }
    if (doc.role !== "faculty") doc.designation = null;
    if (password !== undefined && password !== "") {
      doc.passwordHash = await bcrypt.hash(password, 10);
    }
    await doc.save();
    logger.audit("admin.user.update", req, {
      targetUserId: String(doc._id),
      targetSapId: doc.sapId,
      updatedFields: Object.keys(payload),
      passwordUpdated: Boolean(password),
    });
    return res.json({ item: sanitizeUser(doc) });
  } catch (err) {
    return handleError(res, err, "Failed to update user");
  }
});

router.delete("/users/:id", requirePermission("users:manage", "admin"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid User id" });
    }
    if (req.params.id.toLowerCase() === String(req.user.userId).toLowerCase()) {
      return res.status(400).json({ message: "Cannot soft-delete your own admin account" });
    }
    const existing = await User.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ message: "User not found" });
    if (!req.adminScope.isSuper) {
      if (req.adminScope.type === "scoped_user") {
        return res.status(403).json({ message: "Admin write scope is not configured for your account" });
      }
      if (existing.role === "admin") {
        return res.status(403).json({ message: "Only Super Admin can modify admin users" });
      }
      if (!isUserInScope(req.adminScope, existing)) {
        return res.status(403).json({ message: "User is outside your scope" });
      }
    }
    const doc = await softDeleteById(User, req.params.id, { isActive: false }, USER_SAFE_PROJECTION);
    if (!doc) return res.status(404).json({ message: "User not found" });
    logger.audit("admin.user.soft_delete", req, { targetUserId: req.params.id, targetSapId: doc.sapId });
    return res.json({ item: sanitizeUser(doc), message: "User soft-deleted" });
  } catch (err) {
    return handleError(res, err, "Failed to soft-delete user");
  }
});

router.post("/users/:id/restore", requirePermission("users:manage", "admin"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid User id" });
    }
    const existing = await User.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ message: "User not found" });
    if (!req.adminScope.isSuper) {
      if (req.adminScope.type === "scoped_user") {
        return res.status(403).json({ message: "Admin write scope is not configured for your account" });
      }
      if (existing.role === "admin") {
        return res.status(403).json({ message: "Only Super Admin can modify admin users" });
      }
      if (!isUserInScope(req.adminScope, existing)) {
        return res.status(403).json({ message: "User is outside your scope" });
      }
    }
    const doc = await restoreById(User, req.params.id, { isActive: true }, USER_SAFE_PROJECTION);
    if (!doc) return res.status(404).json({ message: "User not found" });
    logger.audit("admin.user.restore", req, { targetUserId: req.params.id, targetSapId: doc.sapId });
    return res.json({ item: sanitizeUser(doc), message: "User restored" });
  } catch (err) {
    return handleError(res, err, "Failed to restore user");
  }
});

// ORGANIZATIONS, INSTITUTIONS, COLLEGES, PROGRAMMES, SUBJECTS & OFFERINGS
registerStandardCrud({
  path: "/organizations",
  Model: Organization,
  label: "Organization",
  allowedFields: ORGANIZATION_ALLOWED_FIELDS,
  sort: { organizationCode: 1 },
});

registerStandardCrud({
  path: "/institutions",
  Model: Institution,
  label: "Institution",
  allowedFields: INSTITUTION_ALLOWED_FIELDS,
  populate: [{ path: "organizationId", select: "organizationCode name isDeleted" }],
  sort: { institutionCode: 1 },
  beforeCreate: async (payload) => {
    if (payload.organizationId) {
      await assertActiveRef(Organization, payload.organizationId, "Organization");
    }
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (
      Object.prototype.hasOwnProperty.call(payload, "organizationId") &&
      !sameId(payload.organizationId, doc.organizationId)
    ) {
      await assertActiveRef(Organization, payload.organizationId, "Organization");
    }
    return payload;
  },
});

registerStandardCrud({
  path: "/colleges",
  Model: College,
  label: "College",
  allowedFields: COLLEGE_ALLOWED_FIELDS,
  populate: [
    {
      path: "institutionId",
      select: "institutionCode name isDeleted organizationId",
      populate: { path: "organizationId", select: "organizationCode name isDeleted" },
    },
  ],
  sort: { collegeCode: 1 },
  beforeCreate: async (payload) => {
    if (payload.institutionId) {
      await assertActiveRef(Institution, payload.institutionId, "Institution");
    }
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (
      Object.prototype.hasOwnProperty.call(payload, "institutionId") &&
      !sameId(payload.institutionId, doc.institutionId)
    ) {
      await assertActiveRef(Institution, payload.institutionId, "Institution");
    }
    return payload;
  },
});

registerStandardCrud({
  path: "/programmes",
  Model: Programme,
  label: "Programme",
  allowedFields: PROGRAMME_ALLOWED_FIELDS,
  populate: [
    { path: "hodId", select: "sapId name" },
    {
      path: "collegeId",
      select: "collegeCode name isDeleted institutionId",
      populate: {
        path: "institutionId",
        select: "institutionCode name isDeleted organizationId",
        populate: { path: "organizationId", select: "organizationCode name isDeleted" },
      },
    },
  ],
  sort: { programmeCode: 1 },
  transformItem: (item) => ({
    ...item,
    ...getProgrammeCycleDefaults(item),
  }),
  beforeCreate: async (payload) => {
    if (payload.collegeId === "") payload.collegeId = null;
    if (payload.hodId === "") payload.hodId = null;
    if (payload.collegeId) {
      await assertActiveRef(College, payload.collegeId, "College");
    }
    if (payload.hodId) {
      await assertActiveRef(User, payload.hodId, "HOD faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (payload.collegeId === "") payload.collegeId = null;
    if (payload.hodId === "") payload.hodId = null;
    if (
      Object.prototype.hasOwnProperty.call(payload, "collegeId") &&
      payload.collegeId &&
      !sameId(payload.collegeId, doc.collegeId)
    ) {
      await assertActiveRef(College, payload.collegeId, "College");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "hodId") &&
      payload.hodId &&
      !sameId(payload.hodId, doc.hodId)
    ) {
      await assertActiveRef(User, payload.hodId, "HOD faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    return payload;
  },
});

const DEFAULT_TOTAL_SEMESTERS = 6;
const DEFAULT_ACTIVE_SEMESTERS = [1, 3, 5];
const DEFAULT_ACADEMIC_YEAR = "2026-27";

function getProgrammeCycleDefaults(programme) {
  const totalSemesters =
    Number.isInteger(programme?.totalSemesters) && programme.totalSemesters >= 1
      ? programme.totalSemesters
      : DEFAULT_TOTAL_SEMESTERS;
  const activeSemesters =
    Array.isArray(programme?.activeSemesters) && programme.activeSemesters.length
      ? [...programme.activeSemesters]
      : [...DEFAULT_ACTIVE_SEMESTERS];
  const currentAcademicYear = programme?.currentAcademicYear || DEFAULT_ACADEMIC_YEAR;
  return { totalSemesters, activeSemesters, currentAcademicYear };
}

function isValidAcademicYearString(val) {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (!/^\d{4}-\d{2}$/.test(trimmed)) return false;
  const [startStr, endStr] = trimmed.split("-");
  return Number(endStr) === (Number(startStr) + 1) % 100;
}

async function loadScopedProgramme(req, id, { lean = false } = {}) {
  if (!isValidObjectId(id)) {
    throw httpError(400, "Invalid Programme id");
  }
  const q = Programme.findOne({ _id: id, isDeleted: { $ne: true } });
  const programme = lean ? await q.lean() : await q;
  if (!programme) {
    throw httpError(404, "Programme not found");
  }
  if (!isProgrammeInScope(req.adminScope, String(programme._id))) {
    throw httpError(403, "Programme is outside your admin scope");
  }
  return programme;
}

// GET /api/admin/programmes/:id/semester-cycle
router.get(
  "/programmes/:id/semester-cycle",
  requireAnyPermission(["hierarchy:read", "hierarchy:manage"], "admin"),
  async (req, res) => {
  try {
    const programme = await loadScopedProgramme(req, req.params.id, { lean: true });
    const { totalSemesters, activeSemesters, currentAcademicYear } =
      getProgrammeCycleDefaults(programme);

    const countsAgg = await StudentAcademicRecord.aggregate([
      {
        $match: {
          programmeId: programme._id,
          status: "ACTIVE",
          isDeleted: { $ne: true },
        },
      },
      { $group: { _id: "$semester", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);

    const studentCountsBySemester = {};
    for (const row of countsAgg) {
      studentCountsBySemester[row._id] = row.count;
    }

    return res.json({
      programmeId: String(programme._id),
      programmeCode: programme.programmeCode,
      name: programme.name,
      totalSemesters,
      activeSemesters,
      currentAcademicYear,
      semesterHistory: Array.isArray(programme.semesterHistory) ? programme.semesterHistory : [],
      studentCountsBySemester,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load programme semester cycle");
  }
});

// PUT /api/admin/programmes/:id/semester-cycle
router.put(
  "/programmes/:id/semester-cycle",
  requirePermission("hierarchy:manage", "admin"),
  async (req, res) => {
  try {
    const programme = await loadScopedProgramme(req, req.params.id);
    const body = req.body || {};

    let totalSemesters =
      Number.isInteger(programme.totalSemesters) && programme.totalSemesters >= 1
        ? programme.totalSemesters
        : DEFAULT_TOTAL_SEMESTERS;
    if (body.totalSemesters !== undefined) {
      const parsedTotal =
        typeof body.totalSemesters === "number"
          ? body.totalSemesters
          : typeof body.totalSemesters === "string" && /^\d+$/.test(body.totalSemesters.trim())
            ? Number(body.totalSemesters.trim())
            : NaN;
      if (!Number.isInteger(parsedTotal) || parsedTotal < 1 || parsedTotal > 16) {
        return res.status(400).json({ message: "totalSemesters must be an integer between 1 and 16" });
      }
      totalSemesters = parsedTotal;
    }

    const rawActive =
      body.activeSemesters === undefined ? [...DEFAULT_ACTIVE_SEMESTERS] : body.activeSemesters;
    if (!Array.isArray(rawActive) || rawActive.length === 0) {
      return res.status(400).json({ message: "activeSemesters must be a non-empty array" });
    }
    const parsedActive = [];
    for (const entry of rawActive) {
      const n =
        typeof entry === "number"
          ? entry
          : typeof entry === "string" && /^\d+$/.test(entry.trim())
            ? Number(entry.trim())
            : NaN;
      if (!Number.isInteger(n) || n < 1 || n > totalSemesters) {
        return res.status(400).json({
          message: `Each semester in activeSemesters must be an integer between 1 and ${totalSemesters}`,
        });
      }
      parsedActive.push(n);
    }
    if (new Set(parsedActive).size !== parsedActive.length) {
      return res.status(400).json({ message: "activeSemesters must contain unique integers" });
    }
    const activeSemesters = [...parsedActive].sort((a, b) => a - b);

    let academicYear = programme.currentAcademicYear || DEFAULT_ACADEMIC_YEAR;
    if (body.currentAcademicYear !== undefined && body.currentAcademicYear !== "") {
      const trimmedYear = String(body.currentAcademicYear).trim();
      if (!isValidAcademicYearString(trimmedYear)) {
        return res
          .status(400)
          .json({ message: "currentAcademicYear must follow YYYY-YY format (e.g. 2026-27)" });
      }
      academicYear = trimmedYear;
    }

    programme.totalSemesters = totalSemesters;
    programme.activeSemesters = activeSemesters;
    programme.currentAcademicYear = academicYear;
    if (!Array.isArray(programme.semesterHistory)) {
      programme.semesterHistory = [];
    }
    programme.semesterHistory.push({
      academicYear,
      semesters: activeSemesters,
      action: "SET_START",
      changedAt: new Date(),
      changedBy: req.user.userId,
    });
    await programme.save();

    logger.audit("admin.programme.semester_cycle.set", req, {
      targetId: String(programme._id),
      totalSemesters,
      activeSemesters,
      currentAcademicYear: academicYear,
    });

    return res.json({
      programmeId: String(programme._id),
      programmeCode: programme.programmeCode,
      name: programme.name,
      totalSemesters: programme.totalSemesters,
      activeSemesters: programme.activeSemesters,
      currentAcademicYear: programme.currentAcademicYear,
      semesterHistory: programme.semesterHistory,
    });
  } catch (err) {
    return handleError(res, err, "Failed to update programme semester cycle");
  }
});

// POST /api/admin/programmes/:id/advance-semester
router.post(
  "/programmes/:id/advance-semester",
  requirePermission("hierarchy:manage", "admin"),
  async (req, res) => {
  try {
    const programme = await loadScopedProgramme(req, req.params.id);
    const body = req.body || {};

    let nextAcademicYear = null;
    if (body.nextAcademicYear !== undefined && body.nextAcademicYear !== "") {
      const trimmedYear = String(body.nextAcademicYear).trim();
      if (!isValidAcademicYearString(trimmedYear)) {
        return res
          .status(400)
          .json({ message: "nextAcademicYear must follow YYYY-YY format (e.g. 2026-27)" });
      }
      nextAcademicYear = trimmedYear;
    }

    const promoteStudents = body.promoteStudents !== false;
    const { totalSemesters, activeSemesters: previousSemesters, currentAcademicYear } =
      getProgrammeCycleDefaults(programme);
    const nextSemesters = previousSemesters
      .map((s) => (s >= totalSemesters ? 1 : s + 1))
      .sort((a, b) => a - b);

    let passedOutCount = 0;
    let promotedCount = 0;
    if (promoteStudents) {
      const passedOutRes = await StudentAcademicRecord.updateMany(
        {
          programmeId: programme._id,
          status: "ACTIVE",
          isDeleted: { $ne: true },
          semester: { $gte: totalSemesters },
        },
        { $set: { status: "PASSED_OUT" } }
      );
      passedOutCount = passedOutRes.modifiedCount ?? 0;

      const promoteUpdate = { $inc: { semester: 1 } };
      if (nextAcademicYear) {
        promoteUpdate.$set = { academicYear: nextAcademicYear };
      }
      const promotedRes = await StudentAcademicRecord.updateMany(
        {
          programmeId: programme._id,
          status: "ACTIVE",
          isDeleted: { $ne: true },
          semester: { $lt: totalSemesters },
        },
        promoteUpdate
      );
      promotedCount = promotedRes.modifiedCount ?? 0;
    }

    const historyAcademicYear = nextAcademicYear || currentAcademicYear;
    let newStart;
    let newEnd;
    if (body.semesterStartDate || body.semesterEndDate) {
      newStart = body.semesterStartDate ? new Date(body.semesterStartDate) : new Date();
      newEnd = body.semesterEndDate ? new Date(body.semesterEndDate) : null;
      if (
        Number.isNaN(newStart.getTime()) ||
        !newEnd ||
        Number.isNaN(newEnd.getTime()) ||
        newEnd <= newStart
      ) {
        return res.status(400).json({
          message: "semesterEndDate must be a valid date after semesterStartDate",
        });
      }
    } else {
      newStart = new Date();
      newStart.setHours(0, 0, 0, 0);
      const latestOffering = await SubjectOffering.findOne({
        programmeId: programme._id,
        isDeleted: { $ne: true },
      })
        .sort({ semesterEndDate: -1 })
        .select("semesterStartDate semesterEndDate")
        .lean();
      const prevDur =
        latestOffering?.semesterStartDate && latestOffering?.semesterEndDate
          ? new Date(latestOffering.semesterEndDate).getTime() -
            new Date(latestOffering.semesterStartDate).getTime()
          : 0;
      const durationMs = prevDur > 0 ? prevDur : 180 * 24 * 60 * 60 * 1000;
      newEnd = new Date(newStart.getTime() + durationMs);
      newEnd.setHours(23, 59, 59, 999);
    }

    let offeringsUpdated = 0;
    let offeringsCreated = 0;
    let allocationsCreated = 0;

    for (const nextSem of nextSemesters) {
      const prevSem = nextSem === 1 ? totalSemesters : nextSem - 1;
      const updRes = await SubjectOffering.updateMany(
        {
          programmeId: programme._id,
          academicYear: historyAcademicYear,
          semester: nextSem,
          isDeleted: { $ne: true },
        },
        {
          $set: {
            semesterStartDate: newStart,
            semesterEndDate: newEnd,
            isActive: true,
          },
        }
      );
      offeringsUpdated += updRes.modifiedCount ?? 0;

      const existingCount = await SubjectOffering.countDocuments({
        programmeId: programme._id,
        academicYear: historyAcademicYear,
        semester: nextSem,
        isDeleted: { $ne: true },
      });

      if (existingCount === 0) {
        const sourceOfferings = await SubjectOffering.find({
          programmeId: programme._id,
          academicYear: currentAcademicYear,
          semester: prevSem,
          isDeleted: { $ne: true },
        }).lean();

        const fallbackOfferings = sourceOfferings.length
          ? sourceOfferings
          : await SubjectOffering.find({
              programmeId: programme._id,
              semester: prevSem,
              isDeleted: { $ne: true },
            }).lean();

        const seenSubj = new Set();
        const newOfferingDocs = [];
        for (const src of fallbackOfferings) {
          const sid = String(src.subjectId);
          if (seenSubj.has(sid)) continue;
          seenSubj.add(sid);
          newOfferingDocs.push({
            subjectId: src.subjectId,
            programmeId: programme._id,
            academicYear: historyAcademicYear,
            semester: nextSem,
            semesterStartDate: newStart,
            semesterEndDate: newEnd,
            isActive: true,
          });
        }
        if (newOfferingDocs.length) {
          const inserted = await SubjectOffering.insertMany(newOfferingDocs, { ordered: false }).catch(
            (e) => e.insertedDocs || []
          );
          offeringsCreated += inserted.length;
        }
      }

      const existingAllocCount = await SubjectAllocation.countDocuments({
        programmeId: programme._id,
        academicYear: historyAcademicYear,
        semester: nextSem,
        isDeleted: { $ne: true },
      });
      if (existingAllocCount === 0) {
        const srcAllocs = await SubjectAllocation.find({
          programmeId: programme._id,
          academicYear: currentAcademicYear,
          semester: prevSem,
          isDeleted: { $ne: true },
        }).lean();
        if (srcAllocs.length) {
          const newAllocDocs = srcAllocs.map((a) => ({
            teacherId: a.teacherId,
            subjectId: a.subjectId,
            programmeId: programme._id,
            academicYear: historyAcademicYear,
            semester: nextSem,
            division: a.division,
            batch: a.batch || null,
            type: a.type,
          }));
          const insertedAllocs = await SubjectAllocation.insertMany(newAllocDocs, {
            ordered: false,
          }).catch((e) => e.insertedDocs || []);
          allocationsCreated += insertedAllocs.length;
        }
      }

      const existingEnrollCount = await StudentEnrollment.countDocuments({
        programmeId: programme._id,
        academicYear: historyAcademicYear,
        semester: nextSem,
        isDeleted: { $ne: true },
      });
      if (existingEnrollCount === 0) {
        const activeRecords = await StudentAcademicRecord.find({
          programmeId: programme._id,
          semester: nextSem,
          status: "ACTIVE",
          isDeleted: { $ne: true },
        })
          .select("studentId")
          .lean();
        const semOfferings = await SubjectOffering.find({
          programmeId: programme._id,
          academicYear: historyAcademicYear,
          semester: nextSem,
          isActive: true,
          isDeleted: { $ne: true },
        })
          .select("subjectId")
          .lean();
        if (activeRecords.length && semOfferings.length) {
          const enrollDocs = [];
          for (const rec of activeRecords) {
            for (const off of semOfferings) {
              enrollDocs.push({
                studentId: rec.studentId,
                subjectId: off.subjectId,
                programmeId: programme._id,
                academicYear: historyAcademicYear,
                semester: nextSem,
                enrollmentType: "REGULAR",
              });
            }
          }
          await StudentEnrollment.insertMany(enrollDocs, { ordered: false }).catch(() => {});
        }
      }
    }

    programme.activeSemesters = nextSemesters;
    if (nextAcademicYear) {
      programme.currentAcademicYear = nextAcademicYear;
    }
    if (!Array.isArray(programme.semesterHistory)) {
      programme.semesterHistory = [];
    }
    programme.semesterHistory.push({
      academicYear: historyAcademicYear,
      semesters: nextSemesters,
      action: "ADVANCE",
      changedAt: new Date(),
      changedBy: req.user.userId,
    });
    await programme.save();

    logger.audit("admin.programme.semester_cycle.advance", req, {
      targetId: String(programme._id),
      previousSemesters,
      activeSemesters: nextSemesters,
      currentAcademicYear: programme.currentAcademicYear || historyAcademicYear,
      promotedCount,
      passedOutCount,
      offeringsUpdated,
      offeringsCreated,
      allocationsCreated,
      semesterStartDate: newStart,
      semesterEndDate: newEnd,
    });

    return res.json({
      programmeId: String(programme._id),
      previousSemesters,
      activeSemesters: nextSemesters,
      totalSemesters,
      currentAcademicYear: programme.currentAcademicYear || historyAcademicYear,
      promotedCount,
      passedOutCount,
      offeringsUpdated,
      offeringsCreated,
      allocationsCreated,
      semesterStartDate: newStart,
      semesterEndDate: newEnd,
      semesterHistory: programme.semesterHistory,
    });
  } catch (err) {
    return handleError(res, err, "Failed to advance programme semester");
  }
});

registerStandardCrud({
  path: "/subjects",
  Model: Subject,
  label: "Subject",
  allowedFields: SUBJECT_ALLOWED_FIELDS,
  sort: { subjectCode: 1, syllabusYear: -1 },
});

const PROG_HIERARCHY_POPULATE = {
  path: "programmeId",
  select: "programmeCode name isDeleted collegeId",
  populate: {
    path: "collegeId",
    select: "collegeCode name isDeleted institutionId",
    populate: {
      path: "institutionId",
      select: "institutionCode name isDeleted organizationId",
      populate: { path: "organizationId", select: "organizationCode name isDeleted" },
    },
  },
};

registerStandardCrud({
  path: "/offerings",
  Model: SubjectOffering,
  label: "Subject Offering",
  allowedFields: OFFERING_ALLOWED_FIELDS,
  populate: [
    { path: "subjectId", select: "subjectCode syllabusYear name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1 },
  beforeCreate: async (payload) => {
    if (payload.subjectId) await assertActiveRef(Subject, payload.subjectId, "Subject");
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (
      Object.prototype.hasOwnProperty.call(payload, "subjectId") &&
      !sameId(payload.subjectId, doc.subjectId)
    ) {
      await assertActiveRef(Subject, payload.subjectId, "Subject");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

// ALLOCATIONS + REASSIGN
registerStandardCrud({
  path: "/allocations",
  Model: SubjectAllocation,
  label: "Subject Allocation",
  allowedFields: ALLOCATION_ALLOWED_FIELDS,
  populate: [
    { path: "teacherId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode syllabusYear name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1, division: 1 },
  beforeCreate: async (payload) => {
    if (payload.batch !== undefined) {
      payload.batch = normalizeBatchValue(payload.batch, payload.type);
    }
    if (payload.teacherId) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (payload.subjectId) await assertActiveRef(Subject, payload.subjectId, "Subject");
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    const nextType = payload.type || doc.type;
    if (payload.batch !== undefined) {
      payload.batch = normalizeBatchValue(payload.batch, nextType);
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "teacherId") &&
      !sameId(payload.teacherId, doc.teacherId)
    ) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "subjectId") &&
      !sameId(payload.subjectId, doc.subjectId)
    ) {
      await assertActiveRef(Subject, payload.subjectId, "Subject");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

router.post("/allocations/:id/reassign", requirePermission("hierarchy:manage", "admin"), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid allocation id" });
    }
    const { teacherId, syncSessions, syncIca } = req.body || {};
    if (!teacherId) return res.status(400).json({ message: "teacherId is required" });
    if (!isValidObjectId(teacherId)) {
      return res.status(400).json({ message: "Invalid teacherId" });
    }

    const alloc = await SubjectAllocation.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
    });
    if (!alloc) return res.status(404).json({ message: "Allocation not found" });
    if (!isProgrammeInScope(req.adminScope, String(alloc.programmeId))) {
      return res.status(403).json({ message: "Allocation is outside your admin scope" });
    }

    const teacher = await User.findOne({
      _id: teacherId,
      role: "faculty",
      isActive: true,
      isDeleted: { $ne: true },
    }).lean();
    if (!teacher) {
      return res
        .status(400)
        .json({ message: "Target teacher must be an active, non-deleted faculty user" });
    }

    const prevTeacherId = alloc.teacherId;
    alloc.teacherId = teacher._id;
    await alloc.save();

    let syncedSessions = 0;
    if (syncSessions === true) {
      const result = await AttendanceSession.updateMany(
        {
          subjectId: alloc.subjectId,
          programmeId: alloc.programmeId,
          academicYear: alloc.academicYear,
          semester: alloc.semester,
          division: alloc.division,
          batch: alloc.batch,
          type: alloc.type,
          teacherId: prevTeacherId,
          $expr: { $eq: ["$teacherId", "$markedBy"] },
          isDeleted: { $ne: true },
        },
        { $set: { teacherId: teacher._id } }
      );
      syncedSessions = result.modifiedCount || 0;
    }

    let syncedIca = 0;
    if (syncIca === true) {
      const icaResult = await Ica.updateMany(
        {
          subjectId: alloc.subjectId,
          programmeId: alloc.programmeId,
          academicYear: alloc.academicYear,
          semester: alloc.semester,
          teacherId: prevTeacherId,
          isDeleted: { $ne: true },
        },
        { $set: { teacherId: teacher._id, lastModifiedBy: req.user.userId } }
      );
      syncedIca = icaResult.modifiedCount || 0;
    }

    logger.audit("admin.allocation.reassign", req, {
      allocationId: String(alloc._id),
      prevTeacherId: String(prevTeacherId),
      newTeacherId: String(teacher._id),
      syncedSessions,
      syncedIca,
    });
    return res.json({ item: alloc, syncedSessions, syncedIca });
  } catch (err) {
    return handleError(res, err, "Failed to reassign allocation");
  }
});

// ACADEMIC RECORDS + AUTO-SYNCED STUDENT MOVE
registerStandardCrud({
  path: "/academic-records",
  Model: StudentAcademicRecord,
  label: "Academic Record",
  allowedFields: ACADEMIC_RECORD_ALLOWED_FIELDS,
  populate: [
    { path: "studentId", select: "sapId name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1, division: 1, batch: 1 },
  beforeCreate: async (payload) => {
    if (payload.studentId) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (
      Object.prototype.hasOwnProperty.call(payload, "studentId") &&
      !sameId(payload.studentId, doc.studentId)
    ) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

router.post("/academic-records/move-student", requirePermission("hierarchy:manage", "admin"), async (req, res) => {
  try {
    const { recordId, division, batch, semester, academicYear, programmeId, status } = req.body || {};
    if (!recordId) return res.status(400).json({ message: "recordId is required" });
    if (!isValidObjectId(recordId)) {
      return res.status(400).json({ message: "Invalid recordId" });
    }

    const record = await StudentAcademicRecord.findOne({
      _id: recordId,
      isDeleted: { $ne: true },
    });
    if (!record) return res.status(404).json({ message: "Academic record not found" });
    if (!isProgrammeInScope(req.adminScope, String(record.programmeId))) {
      return res.status(403).json({ message: "Academic record is outside your admin scope" });
    }

    const prev = {
      academicYear: record.academicYear,
      semester: record.semester,
      programmeId: record.programmeId,
      division: record.division,
      batch: record.batch,
      status: record.status,
    };

    let targetProg = null;
    if (programmeId !== undefined && programmeId !== "") {
      if (!isValidObjectId(programmeId)) {
        return res.status(400).json({ message: "Invalid programmeId" });
      }
      targetProg = await Programme.findOne({
        _id: programmeId,
        isDeleted: { $ne: true },
      }).lean();
      if (!targetProg) {
        return res.status(400).json({ message: "Target programme not found or deleted" });
      }
      if (!isProgrammeInScope(req.adminScope, String(targetProg._id))) {
        return res.status(403).json({ message: "Target programme is outside your admin scope" });
      }
    }

    if (division !== undefined) {
      const cleanDiv = typeof division === "string" ? division.trim().toUpperCase() : "";
      if (!cleanDiv) return res.status(400).json({ message: "division must be a non-empty string" });
      record.division = cleanDiv;
    }
    if (batch !== undefined) {
      const cleanBatch = typeof batch === "string" ? batch.trim().toUpperCase() : "";
      if (!cleanBatch) return res.status(400).json({ message: "batch must be a non-empty string" });
      record.batch = cleanBatch;
    }
    if (semester !== undefined) {
      const semNum = Number(semester);
      if (!Number.isInteger(semNum) || semNum < 1 || semNum > 16) {
        return res.status(400).json({ message: "semester must be an integer between 1 and 16" });
      }
      record.semester = semNum;
    }
    if (academicYear !== undefined) {
      if (typeof academicYear !== "string" || !academicYear.trim()) {
        return res.status(400).json({ message: "academicYear must be a non-empty string" });
      }
      record.academicYear = academicYear.trim();
    }
    if (targetProg) record.programmeId = targetProg._id;
    if (status !== undefined) record.status = status;

    await record.save();

    const baseEnrollmentFilter = {
      studentId: record.studentId,
      programmeId: prev.programmeId,
      academicYear: prev.academicYear,
      semester: prev.semester,
      isDeleted: { $ne: true },
    };

    const commonSync = {};
    if (division !== undefined) commonSync.division = record.division;
    if (targetProg) commonSync.programmeId = record.programmeId;
    if (semester !== undefined) commonSync.semester = record.semester;
    if (academicYear !== undefined) commonSync.academicYear = record.academicYear;

    const batchChanged = batch !== undefined && record.batch !== prev.batch;
    const programmeChanged = targetProg && !sameId(targetProg._id, prev.programmeId);

    let batchModified = 0;
    let commonModified = 0;
    let updatedLabIds = [];

    try {
      // Only update batch on lab enrollments (where batch is not null) to preserve batch: null on non-lab subjects
      if (batch !== undefined) {
        const labDocs = batchChanged
          ? await StudentEnrollment.find({ ...baseEnrollmentFilter, batch: { $ne: null } })
              .select("_id batch")
              .lean()
          : [];
        const batchResult = await StudentEnrollment.updateMany(
          { ...baseEnrollmentFilter, batch: { $ne: null } },
          { $set: { batch: record.batch } }
        );
        batchModified = batchResult.modifiedCount || 0;
        updatedLabIds = labDocs;
      }

      if (Object.keys(commonSync).length > 0) {
        const commonResult = await StudentEnrollment.updateMany(
          baseEnrollmentFilter,
          { $set: commonSync }
        );
        commonModified = commonResult.modifiedCount || 0;
      }

      if (programmeChanged) {
        await User.updateOne(
          { _id: record.studentId, isDeleted: { $ne: true } },
          { $set: { programmeId: targetProg._id, collegeId: targetProg.collegeId || null } }
        );
      }
    } catch (syncErr) {
      // Best-effort rollback for standalone MongoDB deployments
      await Promise.allSettled([
        StudentAcademicRecord.updateOne({ _id: record._id }, { $set: prev }),
        ...updatedLabIds.map((doc) =>
          StudentEnrollment.updateOne({ _id: doc._id }, { $set: { batch: doc.batch } })
        ),
      ]);
      throw syncErr;
    }

    const syncedEnrollments = Math.max(commonModified, batchModified);
    logger.audit("admin.student.move", req, {
      academicRecordId: String(record._id),
      studentId: String(record.studentId),
      division: record.division,
      batch: record.batch,
      syncedEnrollments,
    });
    return res.json({ item: record, syncedEnrollments });
  } catch (err) {
    return handleError(res, err, "Failed to move student");
  }
});

// ENROLLMENTS
registerStandardCrud({
  path: "/enrollments",
  Model: StudentEnrollment,
  label: "Enrollment",
  allowedFields: ENROLLMENT_ALLOWED_FIELDS,
  populate: [
    { path: "studentId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1, division: 1 },
  beforeCreate: async (payload) => {
    if (payload.batch === "") payload.batch = null;
    if (payload.studentId) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (payload.subjectId) await assertActiveRef(Subject, payload.subjectId, "Subject");
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    if (payload.batch === "") payload.batch = null;
    if (
      Object.prototype.hasOwnProperty.call(payload, "studentId") &&
      !sameId(payload.studentId, doc.studentId)
    ) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "subjectId") &&
      !sameId(payload.subjectId, doc.subjectId)
    ) {
      await assertActiveRef(Subject, payload.subjectId, "Subject");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

// ATTENDANCE SESSIONS
registerStandardCrud({
  path: "/attendance",
  Model: AttendanceSession,
  label: "Attendance Session",
  readPermission: "attendance:read",
  writePermission: "hierarchy:manage",
  allowedFields: ATTENDANCE_ALLOWED_FIELDS,
  populate: [
    { path: "teacherId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode name" },
    { path: "records.studentId", select: "sapId name isDeleted" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { startTime: -1 },
  beforeCreate: async (payload, req) => {
    if (!payload.markedBy) payload.markedBy = req.user.userId;
    if (payload.batch !== undefined) {
      payload.batch = normalizeBatchValue(payload.batch, payload.type);
    }
    if (payload.records !== undefined) {
      payload.records = normalizeAttendanceRecords(payload.records);
    }
    if (payload.teacherId) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (payload.subjectId) await assertActiveRef(Subject, payload.subjectId, "Subject");
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc) => {
    const nextType = payload.type || doc.type;
    if (payload.batch !== undefined) {
      payload.batch = normalizeBatchValue(payload.batch, nextType);
    }
    if (payload.records !== undefined) {
      payload.records = normalizeAttendanceRecords(payload.records);
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "teacherId") &&
      !sameId(payload.teacherId, doc.teacherId)
    ) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "subjectId") &&
      !sameId(payload.subjectId, doc.subjectId)
    ) {
      await assertActiveRef(Subject, payload.subjectId, "Subject");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

// ICA
registerStandardCrud({
  path: "/ica",
  Model: Ica,
  label: "ICA Record",
  readPermission: "ica:read",
  writePermission: "hierarchy:manage",
  allowedFields: ICA_ALLOWED_FIELDS,
  populate: [
    { path: "studentId", select: "sapId name" },
    { path: "teacherId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1 },
  beforeCreate: async (payload, req) => {
    payload.lastModifiedBy = req.user.userId;
    if (payload.status === "ABSENT") payload.marksAwarded = null;
    if (payload.studentId) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (payload.teacherId) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (payload.subjectId) await assertActiveRef(Subject, payload.subjectId, "Subject");
    if (payload.programmeId) await assertActiveRef(Programme, payload.programmeId, "Programme");
    return payload;
  },
  beforeUpdate: async (payload, doc, req) => {
    payload.lastModifiedBy = req.user.userId;
    if (payload.status === "ABSENT") payload.marksAwarded = null;
    if (
      Object.prototype.hasOwnProperty.call(payload, "studentId") &&
      !sameId(payload.studentId, doc.studentId)
    ) {
      await assertActiveRef(User, payload.studentId, "Student user", { role: "student" });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "teacherId") &&
      !sameId(payload.teacherId, doc.teacherId)
    ) {
      await assertActiveRef(User, payload.teacherId, "Faculty user", {
        role: "faculty",
        isActive: true,
      });
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "subjectId") &&
      !sameId(payload.subjectId, doc.subjectId)
    ) {
      await assertActiveRef(Subject, payload.subjectId, "Subject");
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "programmeId") &&
      !sameId(payload.programmeId, doc.programmeId)
    ) {
      await assertActiveRef(Programme, payload.programmeId, "Programme");
    }
    return payload;
  },
});

// GET /api/admin/graph — Relationship graph: Organizations -> Institutions -> Colleges -> Programmes -> Subjects -> Teachers -> Batches/Students
router.get("/graph", requireAnyPermission(["hierarchy:read", "hierarchy:manage"], "admin"), async (req, res) => {
  try {
    const activeFilter = { isDeleted: { $ne: true } };

    const [
      orgDocs,
      instDocs,
      collegeDocs,
      progDocs,
      subjectDocs,
      offeringDocs,
      allocDocs,
      recordDocs,
      enrollmentDocs,
    ] = await Promise.all([
      Organization.find({ ...activeFilter, ...getScopeFilter(req.adminScope, "organizations") })
        .sort({ organizationCode: 1 })
        .lean(),
      Institution.find({ ...activeFilter, ...getScopeFilter(req.adminScope, "institutions") })
        .sort({ institutionCode: 1 })
        .lean(),
      College.find({ ...activeFilter, ...getScopeFilter(req.adminScope, "colleges") })
        .sort({ collegeCode: 1 })
        .lean(),
      Programme.find({ ...activeFilter, ...getScopeFilter(req.adminScope, "programmes") })
        .sort({ programmeCode: 1 })
        .lean(),
      Subject.find(activeFilter).select("_id").lean(),
      SubjectOffering.find({ ...activeFilter, isActive: true })
        .populate({
          path: "subjectId",
          match: activeFilter,
          select: "subjectCode syllabusYear name",
        })
        .sort({ semester: 1 })
        .lean(),
      SubjectAllocation.find(activeFilter)
        .populate({
          path: "teacherId",
          match: activeFilter,
          select: "sapId name email designation phone programmeId createdAt updatedAt",
        })
        .sort({ division: 1, type: 1, batch: 1 })
        .lean(),
      StudentAcademicRecord.find({ ...activeFilter, status: "ACTIVE" })
        .populate("studentId", "sapId name email phone address isDeleted createdAt updatedAt")
        .sort({ division: 1, batch: 1 })
        .lean(),
      StudentEnrollment.find(activeFilter)
        .select("studentId subjectId programmeId academicYear semester")
        .lean(),
    ]);

    const organizations = orgDocs.map((o) => ({
      id: o._id.toString(),
      code: o.organizationCode,
      name: o.name,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }));
    const activeOrgIds = new Set(organizations.map((o) => o.id));

    const institutions = instDocs
      .filter((i) => i.organizationId && activeOrgIds.has(i.organizationId.toString()))
      .map((i) => ({
        id: i._id.toString(),
        code: i.institutionCode,
        name: i.name,
        organizationId: i.organizationId.toString(),
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
      }));
    const activeInstIds = new Set(institutions.map((i) => i.id));

    const colleges = collegeDocs
      .filter((c) => c.institutionId && activeInstIds.has(c.institutionId.toString()))
      .map((c) => ({
        id: c._id.toString(),
        code: c.collegeCode,
        name: c.name,
        institutionId: c.institutionId.toString(),
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      }));
    const activeCollegeIds = new Set(colleges.map((c) => c.id));

    const programmes = progDocs
      .filter((p) => p.collegeId && activeCollegeIds.has(p.collegeId.toString()))
      .map((p) => ({
        id: p._id.toString(),
        code: p.programmeCode,
        name: p.name,
        level: p.level || "Undergraduate",
        deliveryMode: p.deliveryMode || "On Campus",
        credits: p.credits ?? 120,
        hodId: p.hodId ? p.hodId.toString() : "",
        collegeId: p.collegeId.toString(),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }));

    const activeProgIds = new Set(programmes.map((p) => p.id));
    const activeSubjectIds = new Set(subjectDocs.map((s) => s._id.toString()));

    const offerings = offeringDocs
      .filter((o) => o.subjectId && o.programmeId && activeProgIds.has(o.programmeId.toString()))
      .map((o) => ({
        id: o._id.toString(),
        programmeId: o.programmeId.toString(),
        subjectId: o.subjectId._id.toString(),
        subjectCode: o.subjectId.subjectCode,
        subjectName: o.subjectId.name,
        syllabusYear: o.subjectId.syllabusYear,
        semester: o.semester,
        academicYear: o.academicYear,
        semesterStartDate: o.semesterStartDate,
        semesterEndDate: o.semesterEndDate,
        isActive: o.isActive,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      }));

    const activeOfferingKeys = new Set(
      offerings.map((o) => `${o.programmeId}:${o.subjectId}:${o.academicYear}:${o.semester}`)
    );

    const allocations = allocDocs
      .filter(
        (a) =>
          a.teacherId &&
          a.programmeId &&
          a.subjectId &&
          activeOfferingKeys.has(
            `${a.programmeId.toString()}:${a.subjectId.toString()}:${a.academicYear}:${a.semester}`
          )
      )
      .map((a) => ({
        id: a._id.toString(),
        programmeId: a.programmeId.toString(),
        subjectId: a.subjectId.toString(),
        academicYear: a.academicYear,
        semester: a.semester,
        teacherId: a.teacherId._id.toString(),
        teacherName: a.teacherId.name,
        teacherSapId: a.teacherId.sapId,
        teacherEmail: a.teacherId.email,
        teacherDesignation: a.teacherId.designation || "",
        teacherPhone: a.teacherId.phone || "",
        teacherProgrammeId: a.teacherId.programmeId ? a.teacherId.programmeId.toString() : "",
        teacherCreatedAt: a.teacherId.createdAt,
        teacherUpdatedAt: a.teacherId.updatedAt,
        division: a.division,
        batch: a.batch || "ALL",
        type: a.type,
      }));

    const subjectIdsByStudent = new Map();
    for (const enr of enrollmentDocs) {
      if (!enr.subjectId || !enr.studentId || !enr.programmeId) continue;
      const subId = enr.subjectId.toString();
      if (!activeSubjectIds.has(subId)) continue;
      const key = `${enr.studentId}:${enr.programmeId}:${enr.academicYear}:${enr.semester}`;
      if (!subjectIdsByStudent.has(key)) subjectIdsByStudent.set(key, []);
      subjectIdsByStudent.get(key).push(subId);
    }

    const groupMap = new Map();
    for (const rec of recordDocs) {
      if (!rec.studentId || rec.studentId.isDeleted || !rec.programmeId) continue;
      const progId = rec.programmeId.toString();
      if (!activeProgIds.has(progId)) continue;
      const batch = rec.batch || "ALL";
      const key = `${progId}:${rec.division}:${batch}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          key,
          programmeId: progId,
          division: rec.division,
          batch,
          students: [],
        });
      }
      const stuId = rec.studentId._id.toString();
      groupMap.get(key).students.push({
        id: stuId,
        recordId: rec._id.toString(),
        sapId: rec.studentId.sapId,
        name: rec.studentId.name,
        email: rec.studentId.email,
        phone: rec.studentId.phone || "",
        address: rec.studentId.address || "",
        programmeId: progId,
        division: rec.division,
        batch,
        semester: rec.semester,
        academicYear: rec.academicYear,
        status: rec.status,
        subjectIds:
          subjectIdsByStudent.get(`${stuId}:${progId}:${rec.academicYear}:${rec.semester}`) || [],
        createdAt: rec.studentId.createdAt,
        updatedAt: rec.studentId.updatedAt,
      });
    }

    const groups = Array.from(groupMap.values()).map((g) => ({
      ...g,
      students: g.students.sort((a, b) => a.sapId.localeCompare(b.sapId)),
    }));

    return res.json({
      organizations,
      institutions,
      colleges,
      programmes,
      offerings,
      allocations,
      groups,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load relationship graph");
  }
});

router.get("/hierarchy/children", requireAnyPermission(["hierarchy:read", "hierarchy:manage"], "admin"), async (req, res) => {
  try {
    const tier = String(req.query.tier || "root").trim();
    const parentId = req.query.parentId ? String(req.query.parentId).trim() : "";
    const academicYear = req.query.academicYear ? String(req.query.academicYear).trim() : "";
    const { limit, error: limitError } = parseCursorLimit(req.query, 50, 50);
    if (limitError) {
      return res.status(400).json({ message: limitError });
    }
    let skip = 0;
    if (req.query.skip !== undefined && req.query.skip !== "") {
      const rawSkip = String(req.query.skip).trim();
      if (!/^\d+$/.test(rawSkip)) {
        return res.status(400).json({ message: "skip must be a non-negative integer" });
      }
      skip = Number(rawSkip);
    }
    const activeFilter = { isDeleted: { $ne: true } };

    if (tier === "root") {
      const rootFilter = { ...activeFilter, ...getScopeFilter(req.adminScope, "organizations") };
      const [total, orgDocs, years] = await Promise.all([
        Organization.countDocuments(rootFilter),
        Organization.find(rootFilter)
          .sort({ organizationCode: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        SubjectOffering.distinct("academicYear", {
          ...activeFilter,
          isActive: true,
          ...getScopeFilter(req.adminScope, "offerings"),
        }),
      ]);
      const items = orgDocs.map((o) => ({
        id: o._id.toString(),
        code: o.organizationCode,
        name: o.name,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      }));
      return res.json({
        items,
        total,
        limit,
        skip,
        hasMore: skip + orgDocs.length < total,
        nextSkip: skip + orgDocs.length,
        academicYears: years.filter(Boolean).sort().reverse(),
      });
    }

    if (!isValidObjectId(parentId)) {
      return res.status(400).json({ message: "Valid parentId is required" });
    }

    if (tier === "org") {
      const filter = {
        ...activeFilter,
        organizationId: parentId,
        ...getScopeFilter(req.adminScope, "institutions"),
      };
      const [total, docs] = await Promise.all([
        Institution.countDocuments(filter),
        Institution.find(filter).sort({ institutionCode: 1 }).skip(skip).limit(limit).lean(),
      ]);
      return res.json({
        items: docs.map((i) => ({
          id: i._id.toString(),
          code: i.institutionCode,
          name: i.name,
          organizationId: i.organizationId ? i.organizationId.toString() : "",
          createdAt: i.createdAt,
          updatedAt: i.updatedAt,
        })),
        total,
        limit,
        skip,
        hasMore: skip + docs.length < total,
        nextSkip: skip + docs.length,
      });
    }

    if (tier === "inst") {
      const filter = {
        ...activeFilter,
        institutionId: parentId,
        ...getScopeFilter(req.adminScope, "colleges"),
      };
      const [total, docs] = await Promise.all([
        College.countDocuments(filter),
        College.find(filter).sort({ collegeCode: 1 }).skip(skip).limit(limit).lean(),
      ]);
      return res.json({
        items: docs.map((c) => ({
          id: c._id.toString(),
          code: c.collegeCode,
          name: c.name,
          institutionId: c.institutionId ? c.institutionId.toString() : "",
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        })),
        total,
        limit,
        skip,
        hasMore: skip + docs.length < total,
        nextSkip: skip + docs.length,
      });
    }

    if (tier === "college") {
      const filter = {
        ...activeFilter,
        collegeId: parentId,
        ...getScopeFilter(req.adminScope, "programmes"),
      };
      const [total, docs] = await Promise.all([
        Programme.countDocuments(filter),
        Programme.find(filter).sort({ programmeCode: 1 }).skip(skip).limit(limit).lean(),
      ]);
      return res.json({
        items: docs.map((p) => ({
          id: p._id.toString(),
          code: p.programmeCode,
          name: p.name,
          level: p.level || "Undergraduate",
          deliveryMode: p.deliveryMode || "On Campus",
          credits: p.credits ?? 120,
          hodId: p.hodId ? p.hodId.toString() : "",
          collegeId: p.collegeId ? p.collegeId.toString() : "",
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        })),
        total,
        limit,
        skip,
        hasMore: skip + docs.length < total,
        nextSkip: skip + docs.length,
      });
    }

    if (tier === "prog") {
      if (!isProgrammeInScope(req.adminScope, parentId)) {
        return res.status(403).json({ message: "Programme is outside your admin scope" });
      }
      const query = { ...activeFilter, isActive: true, programmeId: parentId };
      if (academicYear) query.academicYear = academicYear;
      const [total, docs] = await Promise.all([
        SubjectOffering.countDocuments(query),
        SubjectOffering.find(query)
          .populate({
            path: "subjectId",
            match: activeFilter,
            select: "subjectCode syllabusYear name",
          })
          .sort({ semester: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ]);
      return res.json({
        items: docs
          .filter((o) => o.subjectId)
          .map((o) => ({
            id: o._id.toString(),
            programmeId: o.programmeId ? o.programmeId.toString() : "",
            subjectId: o.subjectId._id.toString(),
            subjectCode: o.subjectId.subjectCode,
            subjectName: o.subjectId.name,
            syllabusYear: o.subjectId.syllabusYear,
            semester: o.semester,
            academicYear: o.academicYear,
            semesterStartDate: o.semesterStartDate,
            semesterEndDate: o.semesterEndDate,
            isActive: o.isActive,
            createdAt: o.createdAt,
            updatedAt: o.updatedAt,
          })),
        total,
        limit,
        skip,
        hasMore: skip + docs.length < total,
        nextSkip: skip + docs.length,
      });
    }

    if (tier === "subject") {
      const off = await SubjectOffering.findById(parentId).lean();
      if (!off) return res.json({ items: [], total: 0, limit, skip, hasMore: false, nextSkip: 0 });
      if (!isProgrammeInScope(req.adminScope, String(off.programmeId))) {
        return res.status(403).json({ message: "Subject offering is outside your admin scope" });
      }
      const filter = {
        ...activeFilter,
        programmeId: off.programmeId,
        subjectId: off.subjectId,
        academicYear: off.academicYear,
        semester: off.semester,
      };
      const [total, docs] = await Promise.all([
        SubjectAllocation.countDocuments(filter),
        SubjectAllocation.find(filter)
          .populate({
            path: "teacherId",
            match: activeFilter,
            select: "sapId name email designation phone programmeId createdAt updatedAt",
          })
          .sort({ division: 1, type: 1, batch: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ]);
      return res.json({
        items: docs
          .filter((a) => a.teacherId)
          .map((a) => ({
            id: a._id.toString(),
            programmeId: a.programmeId ? a.programmeId.toString() : "",
            subjectId: a.subjectId ? a.subjectId.toString() : "",
            academicYear: a.academicYear,
            semester: a.semester,
            teacherId: a.teacherId._id.toString(),
            teacherName: a.teacherId.name,
            teacherSapId: a.teacherId.sapId,
            teacherEmail: a.teacherId.email,
            teacherDesignation: a.teacherId.designation || "",
            teacherPhone: a.teacherId.phone || "",
            teacherProgrammeId: a.teacherId.programmeId ? a.teacherId.programmeId.toString() : "",
            teacherCreatedAt: a.teacherId.createdAt,
            teacherUpdatedAt: a.teacherId.updatedAt,
            division: a.division,
            batch: a.batch,
            type: a.type,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          })),
        total,
        limit,
        skip,
        hasMore: skip + docs.length < total,
        nextSkip: skip + docs.length,
      });
    }

    return res.status(400).json({ message: `Unknown hierarchy tier: ${tier}` });
  } catch (err) {
    return handleError(res, err, "Failed to load hierarchy children");
  }
});

const DAY_NAME_TO_NUM = {
  "1": 1, mon: 1, monday: 1,
  "2": 2, tue: 2, tues: 2, tuesday: 2,
  "3": 3, wed: 3, wednesday: 3,
  "4": 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  "5": 5, fri: 5, friday: 5,
  "6": 6, sat: 6, saturday: 6,
};
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseDayOfWeek(val) {
  if (val === null || val === undefined) return null;
  const key = String(val).trim().toLowerCase();
  return DAY_NAME_TO_NUM[key] || null;
}

function normalizeTimeHHMM(val) {
  const s = String(val || "").trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2];
  const formatted = `${hh}:${mm}`;
  return TIME_HHMM_RE.test(formatted) ? formatted : null;
}

function slotsOverlap(a, b) {
  return a.dayOfWeek === b.dayOfWeek && a.startTime < b.endTime && b.startTime < a.endTime;
}

function batchesConflict(batchA, batchB) {
  if (!batchA || !batchB) return true;
  return batchA === batchB;
}

function isProgrammeInScope(adminScope, programmeIdStr) {
  if (!adminScope || adminScope.isSuper) return true;
  return Array.isArray(adminScope.programmeIds) && adminScope.programmeIds.includes(programmeIdStr);
}

// GET /api/admin/timetable
router.get("/timetable", requireAnyPermission(["timetable:read", "timetable:manage"], "admin"), async (req, res) => {
  try {
    const scopeFilter = getScopeFilter(req.adminScope, "programmes");
    const filter = { isDeleted: { $ne: true } };

    if (req.query.programmeId && mongoose.Types.ObjectId.isValid(req.query.programmeId)) {
      if (!isProgrammeInScope(req.adminScope, req.query.programmeId)) {
        return res.status(403).json({ message: "Programme is outside your admin scope" });
      }
      filter.programmeId = req.query.programmeId;
    } else if (scopeFilter._id) {
      filter.programmeId = scopeFilter._id;
    }

    if (req.query.academicYear) filter.academicYear = String(req.query.academicYear).trim();
    if (req.query.semester) filter.semester = Number(req.query.semester);
    if (req.query.division) filter.division = String(req.query.division).trim().toUpperCase();

    const slots = await TimetableSlot.find(filter)
      .populate("programmeId", "programmeCode name")
      .populate("subjectId", "subjectCode name")
      .populate("teacherId", "name sapId")
      .sort({ dayOfWeek: 1, startTime: 1, division: 1 })
      .lean();

    return res.json({
      slots: slots.map((s) => ({
        id: s._id.toString(),
        programmeId: s.programmeId?._id?.toString() || "",
        programmeCode: s.programmeId?.programmeCode || "",
        programmeName: s.programmeId?.name || "",
        academicYear: s.academicYear,
        semester: s.semester,
        division: s.division,
        batch: s.batch,
        type: s.type,
        subjectId: s.subjectId?._id?.toString() || "",
        subjectCode: s.subjectId?.subjectCode || "",
        subjectName: s.subjectId?.name || "",
        teacherId: s.teacherId?._id?.toString() || "",
        teacherName: s.teacherId?.name || "",
        teacherSapId: s.teacherId?.sapId || "",
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        room: s.room || "",
      })),
    });
  } catch (err) {
    return handleError(res, err, "Failed to load timetable");
  }
});

// POST /api/admin/timetable/bulk
router.post("/timetable/bulk", requirePermission("timetable:manage", "admin"), async (req, res) => {
  try {
    const { rows, mode = "replace" } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: "At least one timetable row is required" });
    }
    if (rows.length > 500) {
      return res.status(400).json({ message: "Maximum 500 rows per upload" });
    }

    const progCodes = Array.from(
      new Set(rows.map((r) => String(r.programmeCode || "").trim().toUpperCase()).filter(Boolean))
    );
    const subjCodes = Array.from(
      new Set(rows.map((r) => String(r.subjectCode || "").trim().toUpperCase()).filter(Boolean))
    );
    const sapIds = Array.from(
      new Set(rows.map((r) => String(r.teacherSapId || "").trim()).filter(Boolean))
    );

    const [programmes, subjects, teachers] = await Promise.all([
      Programme.find({ programmeCode: { $in: progCodes }, isDeleted: { $ne: true } })
        .select("_id programmeCode")
        .lean(),
      Subject.find({ subjectCode: { $in: subjCodes }, isDeleted: { $ne: true } })
        .select("_id subjectCode")
        .lean(),
      User.find({ sapId: { $in: sapIds }, role: "faculty", isDeleted: { $ne: true } })
        .select("_id sapId name")
        .lean(),
    ]);

    const progByCode = new Map(programmes.map((p) => [p.programmeCode.toUpperCase(), p]));
    const subjByCode = new Map(subjects.map((s) => [s.subjectCode.toUpperCase(), s]));
    const teacherBySap = new Map(teachers.map((t) => [String(t.sapId), t]));

    const progIds = programmes.map((p) => p._id);
    const allocations = await SubjectAllocation.find({
      programmeId: { $in: progIds },
      isDeleted: { $ne: true },
    }).lean();

    const allocMap = new Map();
    for (const al of allocations) {
      const key = [
        al.teacherId.toString(),
        al.subjectId.toString(),
        al.programmeId.toString(),
        al.semester,
        al.division,
        al.batch || "",
        al.type,
        al.academicYear,
      ].join("|");
      allocMap.set(key, al);
    }

    const rowErrors = [];
    const prepared = [];

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i] || {};
      const rowNum = i + 2; // 1-based CSV row including header
      const pCode = String(r.programmeCode || "").trim().toUpperCase();
      const academicYear = String(r.academicYear || "").trim();
      const semester = Number(r.semester);
      const division = String(r.division || "").trim().toUpperCase();
      const rawType = String(r.type || "").trim();
      const type = rawType.toLowerCase() === "lab" ? "Lab" : rawType.toLowerCase() === "theory" ? "Theory" : "";
      const batch = type === "Theory" ? null : String(r.batch || "").trim().toUpperCase() || null;
      const sCode = String(r.subjectCode || "").trim().toUpperCase();
      const tSap = String(r.teacherSapId || "").trim();
      const dayOfWeek = parseDayOfWeek(r.dayOfWeek);
      const startTime = normalizeTimeHHMM(r.startTime);
      const endTime = normalizeTimeHHMM(r.endTime);
      const room = r.room ? String(r.room).trim() : null;

      const prog = progByCode.get(pCode);
      const subj = subjByCode.get(sCode);
      const teacher = teacherBySap.get(tSap);

      if (!prog) {
        rowErrors.push(`Row ${rowNum}: Unknown programmeCode "${pCode}".`);
        continue;
      }
      if (!isProgrammeInScope(req.adminScope, prog._id.toString())) {
        rowErrors.push(`Row ${rowNum}: Programme "${pCode}" is outside your admin scope.`);
        continue;
      }
      if (!academicYear || !Number.isInteger(semester) || semester < 1 || semester > 8 || !division) {
        rowErrors.push(`Row ${rowNum}: Invalid academicYear, semester, or division.`);
        continue;
      }
      if (!type) {
        rowErrors.push(`Row ${rowNum}: type must be "Theory" or "Lab".`);
        continue;
      }
      if (type === "Lab" && !batch) {
        rowErrors.push(`Row ${rowNum}: batch is required for Lab classes.`);
        continue;
      }
      if (type === "Theory" && r.batch && String(r.batch).trim()) {
        rowErrors.push(`Row ${rowNum}: batch must be blank for Theory classes.`);
        continue;
      }
      if (!subj) {
        rowErrors.push(`Row ${rowNum}: Unknown subjectCode "${sCode}".`);
        continue;
      }
      if (!teacher) {
        rowErrors.push(`Row ${rowNum}: Unknown faculty teacherSapId "${tSap}".`);
        continue;
      }
      if (!dayOfWeek) {
        rowErrors.push(`Row ${rowNum}: Invalid dayOfWeek "${r.dayOfWeek}".`);
        continue;
      }
      if (!startTime || !endTime || endTime <= startTime) {
        rowErrors.push(`Row ${rowNum}: Invalid startTime/endTime (${r.startTime} - ${r.endTime}).`);
        continue;
      }

      const allocKey = [
        teacher._id.toString(),
        subj._id.toString(),
        prog._id.toString(),
        semester,
        division,
        batch || "",
        type,
        academicYear,
      ].join("|");
      const alloc = allocMap.get(allocKey);
      if (!alloc) {
        rowErrors.push(
          `Row ${rowNum}: No matching SubjectAllocation for ${tSap} / ${sCode} / ${pCode} Sem ${semester} Div ${division}${batch ? ` Batch ${batch}` : ""} (${type}).`
        );
        continue;
      }

      prepared.push({
        rowNum,
        programmeId: prog._id,
        programmeCode: pCode,
        academicYear,
        semester,
        division,
        batch,
        type,
        subjectId: subj._id,
        teacherId: teacher._id,
        allocationId: alloc._id,
        dayOfWeek,
        startTime,
        endTime,
        room,
      });
    }

    if (rowErrors.length > 0) {
      return res.status(400).json({
        message: rowErrors[0],
        errors: rowErrors.slice(0, 20),
      });
    }

    // Intra-CSV conflict checks
    for (let i = 0; i < prepared.length; i += 1) {
      for (let j = i + 1; j < prepared.length; j += 1) {
        const a = prepared[i];
        const b = prepared[j];
        if (!slotsOverlap(a, b)) continue;

        if (a.teacherId.toString() === b.teacherId.toString()) {
          rowErrors.push(`Rows ${a.rowNum} & ${b.rowNum}: Teacher double-booked on day ${a.dayOfWeek}.`);
        } else if (a.room && b.room && a.room.toLowerCase() === b.room.toLowerCase()) {
          rowErrors.push(`Rows ${a.rowNum} & ${b.rowNum}: Room "${a.room}" double-booked on day ${a.dayOfWeek}.`);
        } else if (
          a.programmeId.toString() === b.programmeId.toString() &&
          a.academicYear === b.academicYear &&
          a.semester === b.semester &&
          a.division === b.division &&
          batchesConflict(a.batch, b.batch)
        ) {
          rowErrors.push(
            `Rows ${a.rowNum} & ${b.rowNum}: Cohort ${a.programmeCode} Div ${a.division} has overlapping classes.`
          );
        }
      }
    }

    if (rowErrors.length > 0) {
      return res.status(409).json({
        message: rowErrors[0],
        errors: rowErrors.slice(0, 20),
      });
    }

    // Build cohort keys being replaced when mode === "replace"
    const cohortKeys = new Set(
      prepared.map((p) => `${p.programmeId}|${p.academicYear}|${p.semester}|${p.division}`)
    );

    const existingSlots = await TimetableSlot.find({
      isDeleted: { $ne: true },
      dayOfWeek: { $in: Array.from(new Set(prepared.map((p) => p.dayOfWeek))) },
    }).lean();

    for (const incoming of prepared) {
      for (const ex of existingSlots) {
        const exCohortKey = `${ex.programmeId}|${ex.academicYear}|${ex.semester}|${ex.division}`;
        if (mode === "replace" && cohortKeys.has(exCohortKey)) continue;
        if (!slotsOverlap(incoming, ex)) continue;

        if (incoming.teacherId.toString() === ex.teacherId.toString()) {
          rowErrors.push(
            `Row ${incoming.rowNum}: Teacher conflicts with an existing class (${ex.startTime}-${ex.endTime}).`
          );
        } else if (
          incoming.room &&
          ex.room &&
          incoming.room.toLowerCase() === ex.room.toLowerCase()
        ) {
          rowErrors.push(
            `Row ${incoming.rowNum}: Room "${incoming.room}" conflicts with an existing class.`
          );
        } else if (
          incoming.programmeId.toString() === ex.programmeId.toString() &&
          incoming.academicYear === ex.academicYear &&
          incoming.semester === ex.semester &&
          incoming.division === ex.division &&
          batchesConflict(incoming.batch, ex.batch)
        ) {
          rowErrors.push(
            `Row ${incoming.rowNum}: Cohort ${incoming.programmeCode} Div ${incoming.division} conflicts with an existing class.`
          );
        }
      }
    }

    if (rowErrors.length > 0) {
      return res.status(409).json({
        message: rowErrors[0],
        errors: rowErrors.slice(0, 20),
      });
    }

    let replacedCount = 0;
    if (mode === "replace") {
      const replaceOr = Array.from(cohortKeys).map((k) => {
        const [programmeId, academicYear, semester, division] = k.split("|");
        return { programmeId, academicYear, semester: Number(semester), division };
      });
      if (replaceOr.length > 0) {
        const delRes = await TimetableSlot.updateMany(
          { isDeleted: { $ne: true }, $or: replaceOr },
          { $set: { isDeleted: true, deletedAt: new Date() } }
        );
        replacedCount = delRes.modifiedCount || 0;
      }
    }

    const docsToInsert = prepared.map(({ rowNum: _rn, programmeCode: _pc, ...doc }) => doc);
    const created = await TimetableSlot.insertMany(docsToInsert);

    // Notify teachers and enrolled students in real time via SSE
    const teacherIds = prepared.map((p) => p.teacherId.toString());
    const studentRecs = await StudentAcademicRecord.find({
      $or: Array.from(cohortKeys).map((k) => {
        const [programmeId, academicYear, semester, division] = k.split("|");
        return { programmeId, academicYear, semester: Number(semester), division };
      }),
      status: "ACTIVE",
      isDeleted: { $ne: true },
    })
      .select("studentId")
      .lean();
    const studentIds = studentRecs.map((s) => s.studentId.toString());
    emitToUsers([...teacherIds, ...studentIds], "calendar_update", { action: "timetable_updated" });

    logger.audit("admin.timetable.bulk_upload", req, {
      mode,
      insertedCount: created.length,
      replacedCount,
      cohortCount: cohortKeys.size,
    });

    return res.status(201).json({
      insertedCount: created.length,
      replacedCount,
      message: `Uploaded ${created.length} timetable slot(s)${replacedCount ? ` (replaced ${replacedCount})` : ""}.`,
    });
  } catch (err) {
    return handleError(res, err, "Failed to upload timetable");
  }
});

// DELETE /api/admin/timetable/:id
router.delete("/timetable/:id", requirePermission("timetable:manage", "admin"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid timetable slot id" });
    }
    const slot = await TimetableSlot.findOne({
      _id: req.params.id,
      isDeleted: { $ne: true },
    });
    if (!slot) {
      return res.status(404).json({ message: "Timetable slot not found" });
    }
    if (!isProgrammeInScope(req.adminScope, slot.programmeId.toString())) {
      return res.status(403).json({ message: "Slot is outside your admin scope" });
    }

    slot.isDeleted = true;
    slot.deletedAt = new Date();
    await slot.save();

    const studentRecs = await StudentAcademicRecord.find({
      programmeId: slot.programmeId,
      academicYear: slot.academicYear,
      semester: slot.semester,
      division: slot.division,
      status: "ACTIVE",
      isDeleted: { $ne: true },
    })
      .select("studentId")
      .lean();
    emitToUsers(
      [slot.teacherId.toString(), ...studentRecs.map((s) => s.studentId.toString())],
      "calendar_update",
      { action: "timetable_deleted" }
    );

    logger.audit("admin.timetable.delete", req, {
      slotId: String(slot._id),
      subjectId: String(slot.subjectId),
      division: slot.division,
    });
    return res.json({ message: "Timetable slot deleted" });
  } catch (err) {
    return handleError(res, err, "Failed to delete timetable slot");
  }
});

module.exports = router;