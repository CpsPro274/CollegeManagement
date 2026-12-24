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
} = require("../models");
const { requireAuth } = require("../middleware/auth");
const { resolveAdminScope } = require("../middleware/adminScope");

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

router.use(requireAuth, resolveAdminScope);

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

function assertWriteScope(scope, path, target = {}) {
  if (!scope || scope.isSuper) return;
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
  return includeDeleted === "true" ? {} : { isDeleted: { $ne: true } };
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
  console.error(fallbackMsg, err);
  return res.status(500).json({ message: fallbackMsg });
}

function parsePagination(query, defaultLimit = 200, maxLimit = 1000) {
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

  let page = 1;
  if (query.page !== undefined && query.page !== "") {
    const rawPage = String(query.page).trim();
    if (!/^\d+$/.test(rawPage)) {
      return { error: "page must be a positive integer" };
    }
    const parsedPage = Number(rawPage);
    if (!Number.isSafeInteger(parsedPage) || parsedPage < 1) {
      return { error: "page must be a positive integer" };
    }
    page = parsedPage;
  }

  let skip = (page - 1) * limit;
  if (query.skip !== undefined && query.skip !== "") {
    const rawSkip = String(query.skip).trim();
    if (!/^\d+$/.test(rawSkip)) {
      return { error: "skip must be a non-negative integer" };
    }
    const parsedSkip = Number(rawSkip);
    if (!Number.isSafeInteger(parsedSkip) || parsedSkip < 0) {
      return { error: "skip must be a non-negative integer" };
    }
    skip = parsedSkip;
  }

  return { limit, page, skip };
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
  limit = 200,
  maxLimit = 1000,
  beforeCreate = null,
  beforeUpdate = null,
}) {
  router.get(path, async (req, res) => {
    try {
      const pagination = parsePagination(req.query, limit, maxLimit);
      if (pagination.error) {
        return res.status(400).json({ message: pagination.error });
      }
      const filter = {
        ...deletedFilter(req.query.includeDeleted),
        ...getScopeFilter(req.adminScope, path),
      };
      let q = Model.find(filter).sort(sort).skip(pagination.skip).limit(pagination.limit);
      for (const pop of populate) q = q.populate(pop);
      const [total, items] = await Promise.all([
        Model.countDocuments(filter),
        q.lean(),
      ]);
      return res.json({
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        hasMore: pagination.skip + items.length < total,
      });
    } catch (err) {
      return handleError(res, err, `Failed to load ${label}`);
    }
  });

  router.post(path, async (req, res) => {
    try {
      let payload = pickFields(req.body || {}, allowedFields);
      assertWriteScope(req.adminScope, path, payload);
      if (beforeCreate) {
        payload = await beforeCreate(payload, req);
      }
      assertWriteScope(req.adminScope, path, payload);
      const doc = await Model.create(payload);
      return res.status(201).json({ item: doc });
    } catch (err) {
      return handleError(res, err, `Failed to create ${label}`);
    }
  });

  router.patch(`${path}/:id`, async (req, res) => {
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
      return res.json({ item: doc });
    } catch (err) {
      return handleError(res, err, `Failed to update ${label}`);
    }
  });

  router.delete(`${path}/:id`, async (req, res) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: `Invalid ${label} id` });
      }
      const existing = await Model.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: `${label} not found` });
      assertWriteScope(req.adminScope, path, existing);
      const doc = await softDeleteById(Model, req.params.id, softDeleteExtra);
      return res.json({ item: doc, message: `${label} soft-deleted` });
    } catch (err) {
      return handleError(res, err, `Failed to soft-delete ${label}`);
    }
  });

  router.post(`${path}/:id/restore`, async (req, res) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ message: `Invalid ${label} id` });
      }
      const existing = await Model.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: `${label} not found` });
      assertWriteScope(req.adminScope, path, existing);
      const doc = await restoreById(Model, req.params.id, restoreExtra);
      return res.json({ item: doc, message: `${label} restored` });
    } catch (err) {
      return handleError(res, err, `Failed to restore ${label}`);
    }
  });
}

// GET /api/admin/overview
router.get("/overview", async (req, res) => {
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
router.get("/users", async (req, res) => {
  try {
    const pagination = parsePagination(req.query, 500, 1000);
    if (pagination.error) {
      return res.status(400).json({ message: pagination.error });
    }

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

    const [total, rawItems] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .select(USER_SAFE_PROJECTION)
        .populate("programmeId", "programmeCode name isDeleted collegeId")
        .populate("collegeId", "collegeCode name isDeleted")
        .sort({ role: 1, sapId: 1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
    ]);

    return res.json({
      items: rawItems.map(sanitizeUser),
      total,
      page: pagination.page,
      limit: pagination.limit,
      hasMore: pagination.skip + rawItems.length < total,
    });
  } catch (err) {
    return handleError(res, err, "Failed to load users");
  }
});

router.post("/users", async (req, res) => {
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
    return res.status(201).json({ item: sanitizeUser(doc) });
  } catch (err) {
    return handleError(res, err, "Failed to create user");
  }
});

router.patch("/users/:id", async (req, res) => {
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
      if (doc.role === "admin" || payload.role === "admin") {
        return res.status(403).json({ message: "Only Super Admin can modify admin users" });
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
    return res.json({ item: sanitizeUser(doc) });
  } catch (err) {
    return handleError(res, err, "Failed to update user");
  }
});

router.delete("/users/:id", async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid User id" });
    }
    if (req.params.id.toLowerCase() === String(req.user.userId).toLowerCase()) {
      return res.status(400).json({ message: "Cannot soft-delete your own admin account" });
    }
    const doc = await softDeleteById(User, req.params.id, { isActive: false }, USER_SAFE_PROJECTION);
    if (!doc) return res.status(404).json({ message: "User not found" });
    return res.json({ item: sanitizeUser(doc), message: "User soft-deleted" });
  } catch (err) {
    return handleError(res, err, "Failed to soft-delete user");
  }
});

router.post("/users/:id/restore", async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid User id" });
    }
    const doc = await restoreById(User, req.params.id, { isActive: true }, USER_SAFE_PROJECTION);
    if (!doc) return res.status(404).json({ message: "User not found" });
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
      populate: { path: "organizationId", select: "isDeleted" },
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
    select: "isDeleted institutionId",
    populate: {
      path: "institutionId",
      select: "isDeleted organizationId",
      populate: { path: "organizationId", select: "isDeleted" },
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

router.post("/allocations/:id/reassign", async (req, res) => {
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
  limit: 500,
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

router.post("/academic-records/move-student", async (req, res) => {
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
  limit: 500,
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
  allowedFields: ATTENDANCE_ALLOWED_FIELDS,
  populate: [
    { path: "teacherId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode name" },
    { path: "records.studentId", select: "sapId name isDeleted" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { startTime: -1 },
  limit: 300,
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
  allowedFields: ICA_ALLOWED_FIELDS,
  populate: [
    { path: "studentId", select: "sapId name" },
    { path: "teacherId", select: "sapId name" },
    { path: "subjectId", select: "subjectCode name" },
    PROG_HIERARCHY_POPULATE,
  ],
  sort: { academicYear: -1, semester: 1 },
  limit: 500,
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
router.get("/graph", async (req, res) => {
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

router.get("/hierarchy/children", async (req, res) => {
  try {
    const tier = String(req.query.tier || "root").trim();
    const parentId = req.query.parentId ? String(req.query.parentId).trim() : "";
    const academicYear = req.query.academicYear ? String(req.query.academicYear).trim() : "";
    const pagination = parsePagination(req.query, 50, 50);
    if (pagination.error) {
      return res.status(400).json({ message: pagination.error });
    }
    const { limit, skip } = pagination;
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

module.exports = router;
