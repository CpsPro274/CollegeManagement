import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TimetableUploadModal from "../components/TimetableUploadModal";
import { PORTALS, PORTAL_LABELS, canAnyInPortal, canInPortal } from "../utils/rbac";
import "./AdminHierarchy.css";
import "./AdminPage.css";

const TABS = [
  { key: "organizations", label: "Organizations", endpoint: "/api/admin/organizations" },
  { key: "institutions", label: "Institutions", endpoint: "/api/admin/institutions" },
  { key: "colleges", label: "Colleges", endpoint: "/api/admin/colleges" },
  { key: "users", label: "Users", endpoint: "/api/admin/users" },
  { key: "programmes", label: "Programmes", endpoint: "/api/admin/programmes" },
  { key: "subjects", label: "Subjects", endpoint: "/api/admin/subjects" },
  { key: "offerings", label: "Offerings", endpoint: "/api/admin/offerings" },
  { key: "allocations", label: "Allocations", endpoint: "/api/admin/allocations" },
  { key: "academic", label: "Academic & Move", endpoint: "/api/admin/academic-records" },
  { key: "enrollments", label: "Enrollments", endpoint: "/api/admin/enrollments" },
  { key: "attendance", label: "Attendance", endpoint: "/api/admin/attendance" },
  { key: "ica", label: "ICA", endpoint: "/api/admin/ica" },
  { key: "rbac", label: "Roles & Permissions", endpoint: "/api/rbac/roles" },
];

const RBAC_RESOURCE_ORDER = [
  "attendance",
  "ica",
  "tests",
  "questions",
  "timetable",
  "notifications",
  "users",
  "hierarchy",
  "rbac",
];

function canAccessAdminTab(user, tabKey) {
  if (tabKey === "users") return canAnyInPortal(user, ["users:read", "users:manage"], "admin");
  if (tabKey === "attendance") return canAnyInPortal(user, ["attendance:read", "hierarchy:manage"], "admin");
  if (tabKey === "ica") return canAnyInPortal(user, ["ica:read", "hierarchy:manage"], "admin");
  if (tabKey === "rbac") return canInPortal(user, "rbac:manage", "admin");
  return canAnyInPortal(user, ["hierarchy:read", "hierarchy:manage"], "admin");
}

function isLockedPortalPermission(role, portalKey, perm) {
  return (
    role?.code === "super_admin" &&
    portalKey === "admin" &&
    perm?.key === "rbac:manage"
  );
}

function normalizeRbacPortals(permsRes, rolesRes) {
  const portals = permsRes?.portals || rolesRes?.portals;
  if (Array.isArray(portals) && portals.length > 0) {
    return portals;
  }
  const portalPermissionKeys =
    permsRes?.portalPermissionKeys || rolesRes?.portalPermissionKeys || {};
  const portalLabels =
    permsRes?.portalLabels || rolesRes?.portalLabels || PORTAL_LABELS;
  return PORTALS.map((key) => ({
    key,
    label: portalLabels[key] || PORTAL_LABELS[key] || key,
    permissionKeys: Array.isArray(portalPermissionKeys[key])
      ? portalPermissionKeys[key]
      : [],
  }));
}

function buildPortalPermMap(role, permissions, portalDefs) {
  const result = {
    student: new Set(),
    faculty: new Set(),
    admin: new Set(),
  };
  if (!role) return result;

  const keyToId = new Map(permissions.map((p) => [p.key, String(p._id)]));
  const idToPerm = new Map(permissions.map((p) => [String(p._id), p]));

  for (const portal of PORTALS) {
    const def = portalDefs.find((p) => p.key === portal);
    const allowedKeys = def ? new Set(def.permissionKeys || []) : null;
    const idsFromRole = role.portalPermissionIds?.[portal];
    const keysFromRole = role.portalPermissions?.[portal];

    if (Array.isArray(idsFromRole)) {
      for (const rawId of idsFromRole) {
        const id = String(rawId);
        const perm = idToPerm.get(id);
        if (perm && (!allowedKeys || allowedKeys.has(perm.key))) {
          result[portal].add(id);
        }
      }
    } else if (Array.isArray(keysFromRole)) {
      for (const key of keysFromRole) {
        if (allowedKeys && !allowedKeys.has(key)) continue;
        const id = keyToId.get(key);
        if (id) result[portal].add(id);
      }
    } else {
      for (const entry of role.permissions || []) {
        const key = typeof entry === "object" ? entry?.key : null;
        const rawId = typeof entry === "object" ? entry?._id : entry;
        const id = rawId && idToPerm.has(String(rawId)) ? String(rawId) : keyToId.get(key);
        const perm = id ? idToPerm.get(id) : null;
        if (perm && (!allowedKeys || allowedKeys.has(perm.key))) {
          result[portal].add(id);
        }
      }
    }

    if (role.code === "super_admin" && portal === "admin") {
      const rbacManageId = keyToId.get("rbac:manage");
      if (rbacManageId) result.admin.add(rbacManageId);
    }
  }

  return result;
}

const OVERVIEW_META = {
  organizations: { tab: "organizations", label: "Organizations" },
  institutions: { tab: "institutions", label: "Institutions" },
  colleges: { tab: "colleges", label: "Colleges" },
  programmes: { tab: "programmes", label: "Programmes" },
  subjects: { tab: "subjects", label: "Subjects" },
  offerings: { tab: "offerings", label: "Offerings" },
  users: { tab: "users", label: "Users" },
  allocations: { tab: "allocations", label: "Allocations" },
  academicRecords: { tab: "academic", label: "Academic Records" },
  enrollments: { tab: "enrollments", label: "Enrollments" },
  attendance: { tab: "attendance", label: "Attendance" },
  ica: { tab: "ica", label: "ICA" },
};

const HIDDEN_ITEM_KEYS = new Set([
  "__v",
  "passwordHash",
  "resetOtpHash",
  "resetOtpExpiresAt",
  "resetOtpVerified",
]);

function isParentDeleted(tab, item) {
  if (tab === "institutions") return Boolean(item.organizationId?.isDeleted);
  if (tab === "colleges") {
    return Boolean(item.institutionId?.isDeleted || item.institutionId?.organizationId?.isDeleted);
  }
  if (tab === "programmes") {
    return Boolean(
      item.collegeId?.isDeleted ||
        item.collegeId?.institutionId?.isDeleted ||
        item.collegeId?.institutionId?.organizationId?.isDeleted
    );
  }
  if (["offerings", "allocations", "academic", "enrollments", "attendance", "ica"].includes(tab)) {
    return Boolean(
      item.programmeId?.isDeleted ||
        item.programmeId?.collegeId?.isDeleted ||
        item.programmeId?.collegeId?.institutionId?.isDeleted ||
        item.programmeId?.collegeId?.institutionId?.organizationId?.isDeleted
    );
  }
  return false;
}

function toDateTimeLocal(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDateTimeLocal(localStr) {
  if (!localStr) return null;
  const d = new Date(localStr);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function calcHoursBetween(startLocal, endLocal) {
  if (!startLocal || !endLocal) return null;
  const start = new Date(startLocal);
  const end = new Date(endLocal);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
  return Number(((end - start) / (1000 * 60 * 60)).toFixed(2));
}

function getDefaultAttendanceTimes() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const datePart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { startTime: `${datePart}T09:00`, endTime: `${datePart}T10:00`, hours: 1 };
}

function formatFieldValue(k, v) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (
    k === "createdAt" ||
    k === "updatedAt" ||
    k === "deletedAt" ||
    k === "startTime" ||
    k === "endTime" ||
    k === "lastLoginAt" ||
    k === "enrolledAt" ||
    k.endsWith("Date") ||
    k.endsWith("At")
  ) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
  }
  if (Array.isArray(v)) {
    if (!v.length) return "—";
    if (k === "records" && typeof v[0] === "object" && v[0] !== null && "isPresent" in v[0]) {
      const present = v.filter((r) => Boolean(r.isPresent)).length;
      return `${present}/${v.length}`;
    }
    return v.map((el) => formatFieldValue(k, el)).join(", ");
  }
  if (typeof v === "object") {
    return (
      v.name ||
      v.organizationCode ||
      v.institutionCode ||
      v.collegeCode ||
      v.programmeCode ||
      v.subjectCode ||
      v.sapId ||
      v._id ||
      JSON.stringify(v)
    );
  }
  return String(v);
}

const CARD_FIELDS_BY_TAB = {
  organizations: ["organizationCode", "name"],
  institutions: ["institutionCode", "organizationId"],
  colleges: ["collegeCode", "institutionId"],
  users: ["email", "role", "phone"],
  programmes: ["programmeCode", "collegeId", "hodId"],
  subjects: ["subjectCode", "syllabusYear", "credits"],
  offerings: ["academicYear", "semester", "isActive"],
  allocations: ["teacherId", "academicYear", "semester"],
  academic: ["programmeId", "semester", "division", "status"],
  enrollments: ["programmeId", "semester", "enrollmentType"],
  attendance: ["teacherId", "startTime", "records"],
  ica: ["examType", "marksAwarded", "maxMarks", "status"],
};

function getCardFields(tab, item) {
  const keys = CARD_FIELDS_BY_TAB[tab];
  if (!keys) return getAllItemFields(item);
  return keys.map((k) => [k, formatFieldValue(k, item[k])]);
}

function getAllItemFields(item) {
  return Object.entries(item)
    .filter(([k]) => !HIDDEN_ITEM_KEYS.has(k))
    .map(([k, v]) => [k, formatFieldValue(k, v)]);
}

function renderTitle(tab, item) {
  switch (tab) {
    case "organizations":
      return `${item.organizationCode} — ${item.name}`;
    case "institutions":
      return `${item.institutionCode} — ${item.name}`;
    case "colleges":
      return `${item.collegeCode} — ${item.name}`;
    case "users":
      return `${item.name} (${item.sapId})`;
    case "programmes":
      return `${item.programmeCode} — ${item.name}`;
    case "subjects":
      return `${item.subjectCode} (${item.syllabusYear}) — ${item.name}`;
    case "offerings":
      return `${item.subjectId?.subjectCode || "Subject"} • ${item.programmeId?.programmeCode || ""}`;
    case "allocations":
      return `${item.subjectId?.subjectCode || "Subject"} • ${item.type} (${item.division}/${item.batch || "ALL"})`;
    case "academic":
      return `${item.studentId?.name || "Student"} (${item.studentId?.sapId || ""})`;
    case "enrollments":
      return `${item.studentId?.sapId || "Student"} → ${item.subjectId?.subjectCode || "Subject"}`;
    case "attendance":
      return `${item.subjectId?.subjectCode || "Subject"} • ${item.type} (${item.division}/${item.batch || "ALL"})`;
    case "ica":
      return `${item.studentId?.sapId || "Student"} • ${item.subjectId?.subjectCode || ""} (${item.examType})`;
    default:
      return item._id;
  }
}

function optionLabel(item, text) {
  return item?.isDeleted ? `${text} (deleted)` : text;
}

function withCurrentOption(list, currentId, labelPrefix = "Deleted/Unknown") {
  if (!currentId || list.some((x) => x._id === currentId)) return list;
  return [{ _id: currentId, _fallbackLabel: `${labelPrefix} (${currentId})`, isDeleted: true }, ...list];
}

function buildPayload(tab, mode, data, user) {
  const trimUpper = (val) => String(val || "").trim().toUpperCase();
  const trimStr = (val) => String(val || "").trim();

  if (tab === "organizations") {
    return { organizationCode: trimUpper(data.organizationCode), name: trimStr(data.name) };
  }
  if (tab === "institutions") {
    return {
      institutionCode: trimUpper(data.institutionCode),
      name: trimStr(data.name),
      organizationId: data.organizationId,
    };
  }
  if (tab === "colleges") {
    return {
      collegeCode: trimUpper(data.collegeCode),
      name: trimStr(data.name),
      institutionId: data.institutionId,
    };
  }
  if (tab === "programmes") {
    if (!data.collegeId) throw new Error("College is required for a programme.");
    if (!data.hodId) throw new Error("HOD is required for a programme.");
    return {
      programmeCode: trimUpper(data.programmeCode),
      name: trimStr(data.name),
      level: data.level || "Undergraduate",
      deliveryMode: data.deliveryMode || "On Campus",
      credits: Number(data.credits) || 120,
      collegeId: data.collegeId,
      hodId: data.hodId,
    };
  }
  if (tab === "users") {
    if (data.role !== "admin" && !data.programmeId) {
      throw new Error("Programme is required for students and faculty.");
    }
    if (data.role === "faculty" && !trimStr(data.designation)) {
      throw new Error("Designation is required for faculty.");
    }
    if (data.role === "admin" && data.adminType === "org_admin" && !data.organizationId) {
      throw new Error("Organization is required for Org Admin.");
    }
    if (data.role === "admin" && data.adminType === "institute_admin" && !data.institutionId) {
      throw new Error("Institution is required for Institute Admin.");
    }
    if (data.role === "admin" && data.adminType === "college_admin" && !data.collegeId) {
      throw new Error("College is required for College Admin.");
    }
    const payload = {
      sapId: trimStr(data.sapId),
      name: trimStr(data.name),
      email: trimStr(data.email).toLowerCase(),
      role: data.role,
      adminType: data.role === "admin" ? data.adminType || "super_admin" : null,
      organizationId:
        data.role === "admin" && data.adminType === "org_admin" ? data.organizationId || null : null,
      institutionId:
        data.role === "admin" && data.adminType === "institute_admin"
          ? data.institutionId || null
          : null,
      collegeId:
        data.role === "admin" && data.adminType === "college_admin" ? data.collegeId || null : null,
      programmeId: data.programmeId || null,
      designation: data.role === "faculty" ? trimStr(data.designation) : null,
      phone: trimStr(data.phone) || null,
      address: trimStr(data.address) || null,
    };
    if (mode === "edit" && typeof data.isActive === "boolean") {
      payload.isActive = data.isActive;
    }
    const pw = String(data.password || "");
    if (mode === "create") {
      if (pw.length < 6) throw new Error("Password must be at least 6 characters.");
      payload.password = pw;
    } else if (pw.length > 0) {
      if (pw.length < 6) {
        throw new Error("New password must be at least 6 characters (or leave blank to keep current).");
      }
      payload.password = pw;
    }
    return payload;
  }
  if (tab === "subjects") {
    const hasTheory = Boolean(data.hasTheory);
    const hasLab = Boolean(data.hasLab);
    if (!hasTheory && !hasLab) {
      throw new Error("A subject must have Theory, Lab, or both.");
    }
    return {
      subjectCode: trimUpper(data.subjectCode),
      syllabusYear: trimStr(data.syllabusYear),
      name: trimStr(data.name),
      credits: Number(data.credits),
      isElective: Boolean(data.isElective),
      hasTheory,
      hasLab,
    };
  }
  if (tab === "offerings") {
    if (!data.semesterStartDate || !data.semesterEndDate) {
      throw new Error("Start date and end date are required.");
    }
    const startIso = `${data.semesterStartDate}T00:00:00.000Z`;
    const endIso = `${data.semesterEndDate}T23:59:59.000Z`;
    if (new Date(endIso) <= new Date(startIso)) {
      throw new Error("Semester end date must be after start date.");
    }
    return {
      subjectId: data.subjectId,
      programmeId: data.programmeId,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      semesterStartDate: startIso,
      semesterEndDate: endIso,
      isActive: Boolean(data.isActive),
    };
  }
  if (tab === "allocations") {
    const batchVal = data.type === "Theory" ? null : trimUpper(data.batch) || null;
    if (data.type === "Lab" && !batchVal) {
      throw new Error("Batch is required for Lab allocations.");
    }
    return {
      teacherId: data.teacherId,
      subjectId: data.subjectId,
      programmeId: data.programmeId,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      division: trimUpper(data.division),
      batch: batchVal,
      type: data.type,
    };
  }
  if (tab === "academic") {
    const batchVal = trimUpper(data.batch);
    if (!batchVal) throw new Error("Batch is required for academic records.");
    return {
      studentId: data.studentId,
      programmeId: data.programmeId,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      division: trimUpper(data.division),
      batch: batchVal,
      status: data.status || "ACTIVE",
    };
  }
  if (tab === "enrollments") {
    return {
      studentId: data.studentId,
      subjectId: data.subjectId,
      programmeId: data.programmeId,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      division: trimUpper(data.division),
      batch: trimUpper(data.batch) || null,
      enrollmentType: data.enrollmentType || "REGULAR",
    };
  }
  if (tab === "attendance") {
    const batchVal = data.type === "Theory" ? null : trimUpper(data.batch) || null;
    if (data.type === "Lab" && !batchVal) {
      throw new Error("Batch is required for Lab attendance sessions.");
    }
    const startIso = fromDateTimeLocal(data.startTime);
    const endIso = fromDateTimeLocal(data.endTime);
    if (!startIso || !endIso) {
      throw new Error("Valid start and end date/time are required.");
    }
    if (new Date(endIso) <= new Date(startIso)) {
      throw new Error("End time must be after start time.");
    }
    const duration = Number(((new Date(endIso) - new Date(startIso)) / (1000 * 60 * 60)).toFixed(2));
    const hours = Number(data.hours);
    if (!Number.isFinite(hours) || hours < 0.5) {
      throw new Error("Hours must be at least 0.5.");
    }
    if (Math.abs(duration - hours) > 0.01) {
      throw new Error(`Hours (${hours}) must match Start/End duration (${duration}h).`);
    }
    const records = (data.records || []).map((r) => ({
      studentId: r.studentId?._id || r.studentId,
      isPresent: Boolean(r.isPresent),
    }));
    if (records.length === 0) {
      throw new Error("Add at least one student record before saving the attendance session.");
    }
    return {
      subjectId: data.subjectId,
      teacherId: data.teacherId,
      markedBy: data.markedBy || user?.id || user?._id || "",
      programmeId: data.programmeId,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      division: trimUpper(data.division),
      batch: batchVal,
      type: data.type,
      hours,
      isExtra: Boolean(data.isExtra),
      startTime: startIso,
      endTime: endIso,
      records,
    };
  }
  if (tab === "ica") {
    const maxMarks = Number(data.maxMarks);
    if (!Number.isFinite(maxMarks) || maxMarks < 1) {
      throw new Error("Max marks must be at least 1.");
    }
    let marksAwarded = null;
    if (data.status === "PRESENT") {
      if (data.marksAwarded === "" || data.marksAwarded === null || data.marksAwarded === undefined) {
        throw new Error("Marks awarded is required when status is PRESENT.");
      }
      marksAwarded = Number(data.marksAwarded);
      if (!Number.isFinite(marksAwarded) || marksAwarded < 0 || marksAwarded > maxMarks) {
        throw new Error(`Marks awarded must be between 0 and ${maxMarks}.`);
      }
      if (!Number.isInteger(marksAwarded * 2)) {
        throw new Error("Marks awarded must be a whole or half mark (e.g. 15 or 15.5).");
      }
    }
    return {
      studentId: data.studentId,
      subjectId: data.subjectId,
      programmeId: data.programmeId,
      teacherId: data.teacherId,
      lastModifiedBy: data.lastModifiedBy || user?.id || user?._id || "",
      examType: data.examType,
      academicYear: trimStr(data.academicYear),
      semester: Number(data.semester),
      maxMarks,
      marksAwarded,
      status: data.status,
    };
  }
  return {};
}

function resolveEntity(val, list, fallbackObj = null) {
  if (!val) return null;
  const id = typeof val === "object" ? val._id : val;
  const found = list.find((x) => String(x._id) === String(id)) || null;
  const fb = fallbackObj && String(fallbackObj._id) === String(id) ? fallbackObj : null;
  if (!found && !fb && typeof val !== "object") return null;
  return {
    ...(typeof val === "object" ? val : {}),
    ...(fb || {}),
    ...(found || {}),
  };
}

function getProgrammeHierarchy(item, lookups) {
  const collegeObj = resolveEntity(item.collegeId, lookups.colleges);
  const instObj = resolveEntity(collegeObj?.institutionId, lookups.institutions);
  const orgObj = resolveEntity(instObj?.organizationId, lookups.organizations);

  return {
    orgName: orgObj?.organizationCode || orgObj?.name || "SVKM",
    instName: instObj?.institutionCode || instObj?.name || "Institute",
    schoolName: collegeObj?.name || collegeObj?.collegeCode || "School",
    programmeName: item.programmeCode || item.name || "Programme",
  };
}

function HierarchyTierIcon({ tier }) {
  if (tier === "org") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
        <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
        <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
        <path d="M10 6h4M10 10h4M10 14h4M10 18h4" />
      </svg>
    );
  }
  if (tier === "inst") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="5" rx="1" />
        <rect x="3" y="16" width="6" height="5" rx="1" />
        <rect x="15" y="16" width="6" height="5" rx="1" />
        <path d="M12 8v4M6 16v-4h12v4" />
      </svg>
    );
  }
  if (tier === "college") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 21h18M4 10h16M6 10v11M10 10v11M14 10v11M18 10v11M12 3l9 7H3z" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  );
}

function HierarchyAncestry({ chain }) {
  if (!chain?.length) return null;
  return (
    <div className="hg-drawer-section admin-modal-hierarchy">
      <span className="hg-section-label">Ancestry chain · root first</span>
      <div className="hg-ancestry">
        {chain.map((anc, idx) => (
          <div
            key={`${anc.tierKey}:${idx}`}
            className={`hg-ancestry-row admin-ancestry-row ${idx === chain.length - 1 ? "current" : ""}`}
            style={{ paddingLeft: `${idx * 14}px` }}
          >
            {idx > 0 && <span className="hg-ancestry-arrow">↳</span>}
            <span className={`hg-ancestry-icon tier-${anc.tierKey}`}>
              <HierarchyTierIcon tier={anc.tierKey} />
            </span>
            <strong>{anc.name}</strong>
            <small>{anc.tierLabel}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function getItemHierarchyTrail(tab, item, lookups, rawItem = null) {
  if (!item || tab === "subjects") return [];

  const orgNode = (o) => {
    const name = o?.name || o?.organizationCode;
    return name ? { tierKey: "org", tierLabel: "Organization", name } : null;
  };
  const instNode = (i) => {
    const name = i?.name || i?.institutionCode;
    return name ? { tierKey: "inst", tierLabel: "Institute", name } : null;
  };
  const colNode = (c) => {
    const name = c?.name || c?.collegeCode;
    return name ? { tierKey: "college", tierLabel: "College", name } : null;
  };
  const progNode = (p) => {
    const name = p?.name || p?.programmeCode;
    return name ? { tierKey: "prog", tierLabel: "Programme", name } : null;
  };

  if (tab === "organizations") {
    return [orgNode(item)].filter(Boolean);
  }
  if (tab === "institutions") {
    const org = resolveEntity(item.organizationId, lookups.organizations, rawItem?.organizationId);
    return [orgNode(org), instNode(item)].filter(Boolean);
  }
  if (tab === "colleges") {
    const inst = resolveEntity(item.institutionId, lookups.institutions, rawItem?.institutionId);
    const org = resolveEntity(inst?.organizationId, lookups.organizations);
    return [orgNode(org), instNode(inst), colNode(item)].filter(Boolean);
  }
  if (tab === "programmes") {
    const col = resolveEntity(item.collegeId, lookups.colleges, rawItem?.collegeId);
    const inst = resolveEntity(col?.institutionId, lookups.institutions);
    const org = resolveEntity(inst?.organizationId, lookups.organizations);
    return [orgNode(org), instNode(inst), colNode(col), progNode(item)].filter(Boolean);
  }
  if (["offerings", "allocations", "academic", "enrollments", "attendance", "ica"].includes(tab)) {
    const prog = resolveEntity(item.programmeId, lookups.programmes, rawItem?.programmeId);
    const col = resolveEntity(prog?.collegeId, lookups.colleges);
    const inst = resolveEntity(col?.institutionId, lookups.institutions);
    const org = resolveEntity(inst?.organizationId, lookups.organizations);
    return [orgNode(org), instNode(inst), colNode(col), progNode(prog)].filter(Boolean);
  }
  if (tab === "users") {
    const prog = resolveEntity(item.programmeId, lookups.programmes, rawItem?.programmeId);
    const col = resolveEntity(item.collegeId || prog?.collegeId, lookups.colleges, rawItem?.collegeId);
    const inst = resolveEntity(
      item.institutionId || col?.institutionId,
      lookups.institutions,
      rawItem?.institutionId
    );
    const org = resolveEntity(
      item.organizationId || inst?.organizationId,
      lookups.organizations,
      rawItem?.organizationId
    );
    return [orgNode(org), instNode(inst), colNode(col), progNode(prog)].filter(Boolean);
  }
  return [];
}

function AdminPage({
  user,
  token,
  onNavigate,
  programmesOnly = false,
  externalTab,
  onTabChange,
  onOverviewSync,
}) {
  const [showTimetableModal, setShowTimetableModal] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    if (programmesOnly) return "programmes";
    if (externalTab && TABS.some((t) => t.key === externalTab) && canAccessAdminTab(user, externalTab)) {
      return externalTab;
    }
    const prefillTab = sessionStorage.getItem("admin_prefill_tab");
    if (prefillTab !== null) {
      sessionStorage.removeItem("admin_prefill_tab");
      if (TABS.some((t) => t.key === prefillTab) && canAccessAdminTab(user, prefillTab)) {
        return prefillTab;
      }
    }
    const param = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some((t) => t.key === param) && canAccessAdminTab(user, param)) {
      return param;
    }
    return TABS.find((t) => canAccessAdminTab(user, t.key))?.key || "users";
  });
  const [overview, setOverview] = useState(null);
  const [items, setItems] = useState([]);
  const [lookups, setLookups] = useState({
    organizations: [],
    institutions: [],
    colleges: [],
    users: [],
    programmes: [],
    subjects: [],
  });
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem("admin_view_mode") || "list");
  const [search, setSearch] = useState(() => {
    const prefill = sessionStorage.getItem("admin_prefill_search");
    if (prefill !== null) {
      sessionStorage.removeItem("admin_prefill_search");
      return prefill;
    }
    return new URLSearchParams(window.location.search).get("q") || "";
  });
  const [loadedKey, setLoadedKey] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMoreRef = useRef(null);
  const [paginationMeta, setPaginationMeta] = useState({
    total: 0,
    limit: 60,
    hasMore: false,
    nextCursor: null,
  });
  const [reloadTick, setReloadTick] = useState(0);
  const [lookupTick, setLookupTick] = useState(0);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [programLevel, setProgramLevel] = useState("All levels");
  const [deliveryMode, setDeliveryMode] = useState("All modes");
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [organizationFilter, setOrganizationFilter] = useState("");
  const [academicYear, setAcademicYear] = useState("2026-27");

  const isSuperAdmin = Boolean(
    user?.role === "admin" && (user?.adminType || "super_admin") === "super_admin"
  );
  const canManageRbac = canInPortal(user, "rbac:manage", "admin");
  const canManageTimetable = canInPortal(user, "timetable:manage", "admin");
  const canAccessTab = useCallback(
    (tabKey) => canAccessAdminTab(user, tabKey),
    [user]
  );
  const canManageActiveTab = useMemo(() => {
    if (activeTab === "users") return canInPortal(user, "users:manage", "admin");
    if (activeTab === "rbac") return canManageRbac;
    return canInPortal(user, "hierarchy:manage", "admin");
  }, [activeTab, user, canManageRbac]);

  useEffect(() => {
    if (programmesOnly || canAccessTab(activeTab)) return;
    const firstAllowed = TABS.find((t) => canAccessTab(t.key));
    if (firstAllowed && firstAllowed.key !== activeTab) {
      setActiveTab(firstAllowed.key);
    }
  }, [activeTab, canAccessTab, programmesOnly]);
  const [rbacRoles, setRbacRoles] = useState([]);
  const [roleSearch, setRoleSearch] = useState("");

  useEffect(() => {
    if (programmesOnly || !externalTab || externalTab === activeTab) return;
    if (TABS.some((t) => t.key === externalTab) && canAccessTab(externalTab)) {
      setActiveTab(externalTab);
      setSearch("");
      setError("");
      setToast("");
    }
  }, [externalTab, activeTab, canAccessTab, programmesOnly]);

  useEffect(() => {
    if (!programmesOnly) onTabChange?.(activeTab);
  }, [activeTab, onTabChange, programmesOnly]);

  useEffect(() => {
    if (!programmesOnly) {
      onOverviewSync?.({ counts: overview, rolesCount: rbacRoles.length || null });
    }
  }, [overview, rbacRoles.length, onOverviewSync, programmesOnly]);
  const [rbacPermissions, setRbacPermissions] = useState([]);
  const [rbacPortals, setRbacPortals] = useState([]);
  const [rbacLoading, setRbacLoading] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const selectedRoleIdRef = useRef("");
  const [activePortalTab, setActivePortalTab] = useState("student");
  const [selectedPortalPermIds, setSelectedPortalPermIds] = useState(() => ({
    student: new Set(),
    faculty: new Set(),
    admin: new Set(),
  }));
  const [rbacSaving, setRbacSaving] = useState(false);
  const [savingPortal, setSavingPortal] = useState("");
  const [newRoleModal, setNewRoleModal] = useState(null);
  const [assigningUserId, setAssigningUserId] = useState("");

  // Semester Rotation state (Programmes tab)
  const [semesterCycleProgId, setSemesterCycleProgId] = useState("");
  const [semesterCycleData, setSemesterCycleData] = useState(null);
  const [cycleLoading, setCycleLoading] = useState(false);
  const [cycleSaving, setCycleSaving] = useState(false);
  const [startSemestersInput, setStartSemestersInput] = useState("1, 3, 5");
  const [cycleTotalSemesters, setCycleTotalSemesters] = useState(6);
  const [cycleAcademicYear, setCycleAcademicYear] = useState("2026-27");
  const [nextAcademicYear, setNextAcademicYear] = useState("");
  const [promoteStudents, setPromoteStudents] = useState(true);

  useEffect(() => {
    if (!programmesOnly) return undefined;
    const onShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const searchEl =
          document.querySelector(".programmes-admin-page .programs-global-search") ||
          document.querySelector(".programmes-admin-page .admin-search");
        searchEl?.focus();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [programmesOnly]);

  // Modals
  const [editor, setEditor] = useState(null); // { mode: 'create'|'edit', id?, data: {} }
  const [moveModal, setMoveModal] = useState(null);
  const [reassignModal, setReassignModal] = useState(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);

  const requestKey = `${activeTab}:${includeDeleted}:${reloadTick}`;
  const loading = loadedKey !== requestKey;

  const headers = useMemo(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  const apiCall = useCallback(
    async (url, options = {}) => {
      const res = await fetch(url, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
      return data;
    },
    [headers]
  );

  const refreshAll = useCallback(() => {
    setLookupTick((n) => n + 1);
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const [orgRes, instRes, colRes, uRes, pRes, sRes, ovRes] = await Promise.allSettled([
        apiCall("/api/admin/organizations?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/institutions?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/colleges?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/users?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/programmes?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/subjects?includeDeleted=true&limit=1000"),
        apiCall("/api/admin/overview"),
      ]);
      if (!active) return;

      setLookups((prev) => ({
        organizations: orgRes.status === "fulfilled" ? orgRes.value.items || [] : prev.organizations,
        institutions: instRes.status === "fulfilled" ? instRes.value.items || [] : prev.institutions,
        colleges: colRes.status === "fulfilled" ? colRes.value.items || [] : prev.colleges,
        users: uRes.status === "fulfilled" ? uRes.value.items || [] : prev.users,
        programmes: pRes.status === "fulfilled" ? pRes.value.items || [] : prev.programmes,
        subjects: sRes.status === "fulfilled" ? sRes.value.items || [] : prev.subjects,
      }));
      if (ovRes.status === "fulfilled") {
        setOverview(ovRes.value.counts || null);
      }
    })();
    return () => {
      active = false;
    };
  }, [lookupTick, apiCall]);

  useEffect(() => {
    let active = true;
    if (activeTab === "rbac" || (!programmesOnly && !canAccessTab(activeTab))) {
      setLoadedKey(requestKey);
      return () => {
        active = false;
      };
    }
    const tab = TABS.find((t) => t.key === activeTab);
    (async () => {
      try {
        const data = await apiCall(`${tab.endpoint}?includeDeleted=${includeDeleted}&limit=60`);
        if (!active) return;
        const loadedItems = data.items || [];
        setItems(loadedItems);
        setPaginationMeta({
          total: typeof data.total === "number" ? data.total : loadedItems.length,
          limit: data.limit || 60,
          hasMore: Boolean(data.hasMore),
          nextCursor: data.nextCursor || null,
        });
        setError("");
      } catch (err) {
        if (!active) return;
        setError(err.message);
      } finally {
        if (active) setLoadedKey(requestKey);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab, includeDeleted, requestKey, apiCall, programmesOnly, canAccessTab]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !paginationMeta.hasMore || !paginationMeta.nextCursor) return;
    const tab = TABS.find((t) => t.key === activeTab);
    if (!tab) return;
    setLoadingMore(true);
    try {
      const data = await apiCall(
        `${tab.endpoint}?includeDeleted=${includeDeleted}&limit=60&cursor=${encodeURIComponent(
          paginationMeta.nextCursor
        )}`
      );
      const nextItems = data.items || [];
      setItems((prev) => {
        const seen = new Set(prev.map((x) => String(x._id)));
        return [...prev, ...nextItems.filter((x) => !seen.has(String(x._id)))];
      });
      setPaginationMeta({
        total: typeof data.total === "number" ? data.total : 0,
        limit: data.limit || 60,
        hasMore: Boolean(data.hasMore),
        nextCursor: data.nextCursor || null,
      });
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, paginationMeta, activeTab, includeDeleted, apiCall]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || loading || loadingMore || !paginationMeta.hasMore || !paginationMeta.nextCursor) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, loadingMore, paginationMeta.hasMore, paginationMeta.nextCursor, handleLoadMore]);

  const loadRbacRoles = useCallback(async () => {
    if (!canManageRbac) return [];
    const res = await apiCall("/api/rbac/roles");
    const rolesList = Array.isArray(res) ? res : res.roles || res.items || [];
    setRbacRoles(rolesList);
    if (!Array.isArray(res) && (res?.portals || res?.portalPermissionKeys)) {
      setRbacPortals(normalizeRbacPortals(null, res));
    }
    return rolesList;
  }, [apiCall, canManageRbac]);

  const applySelectedRole = useCallback((role, perms, portals) => {
    const nextId = role?._id || "";
    selectedRoleIdRef.current = nextId;
    setSelectedRoleId(nextId);
    setSelectedPortalPermIds(buildPortalPermMap(role || null, perms, portals));
  }, []);

  useEffect(() => {
    if (!canManageRbac) return undefined;
    if (activeTab !== "rbac" && activeTab !== "users") return undefined;
    let active = true;
    (async () => {
      if (activeTab === "rbac") setRbacLoading(true);
      try {
        if (activeTab === "rbac") {
          const [rolesRes, permsRes] = await Promise.all([
            apiCall("/api/rbac/roles"),
            apiCall("/api/rbac/permissions"),
          ]);
          if (!active) return;
          const rolesList = Array.isArray(rolesRes)
            ? rolesRes
            : rolesRes.roles || rolesRes.items || [];
          const permsList = Array.isArray(permsRes)
            ? permsRes
            : permsRes.permissions || permsRes.items || [];
          const nextPortals = normalizeRbacPortals(permsRes, rolesRes);
          setRbacRoles(rolesList);
          setRbacPermissions(permsList);
          setRbacPortals(nextPortals);
          const prevId = selectedRoleIdRef.current;
          const targetRole =
            (prevId && rolesList.find((r) => r._id === prevId)) || rolesList[0] || null;
          applySelectedRole(targetRole, permsList, nextPortals);
          setError("");
        } else {
          await loadRbacRoles();
        }
      } catch (err) {
        if (active && activeTab === "rbac") setError(err.message);
      } finally {
        if (active && activeTab === "rbac") setRbacLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeTab, canManageRbac, apiCall, loadRbacRoles, applySelectedRole]);

  const selectedRole = useMemo(
    () => rbacRoles.find((r) => r._id === selectedRoleId) || null,
    [rbacRoles, selectedRoleId]
  );

  const portalSections = useMemo(() => {
    const sourcePortals = rbacPortals.length
      ? rbacPortals
      : PORTALS.map((key) => ({
          key,
          label: PORTAL_LABELS[key],
          permissionKeys: [],
        }));
    const orderMap = new Map(PORTALS.map((p, idx) => [p, idx]));
    const ordered = [...sourcePortals].sort(
      (a, b) => (orderMap.get(a.key) ?? 99) - (orderMap.get(b.key) ?? 99)
    );

    return ordered.map((portal) => {
      const allowedSet = new Set(portal.permissionKeys || []);
      const portalPerms = rbacPermissions.filter((p) => allowedSet.has(p.key));
      const groups = new Map();
      for (const p of portalPerms) {
        const res = p.resource || "other";
        if (!groups.has(res)) groups.set(res, []);
        groups.get(res).push(p);
      }
      const orderedKeys = [
        ...RBAC_RESOURCE_ORDER.filter((k) => groups.has(k)),
        ...Array.from(groups.keys())
          .filter((k) => !RBAC_RESOURCE_ORDER.includes(k))
          .sort(),
      ];
      return {
        key: portal.key,
        label: portal.label || PORTAL_LABELS[portal.key] || portal.key,
        permissions: portalPerms,
        groups: orderedKeys.map((resource) => ({
          resource,
          permissions: groups.get(resource),
        })),
      };
    });
  }, [rbacPortals, rbacPermissions]);

  const isRbacDirty = useMemo(() => {
    if (!selectedRole) return false;
    const saved = buildPortalPermMap(selectedRole, rbacPermissions, rbacPortals);
    return PORTALS.some((p) => {
      const cur = selectedPortalPermIds[p] || new Set();
      const orig = saved[p] || new Set();
      if (cur.size !== orig.size) return true;
      for (const id of cur) {
        if (!orig.has(id)) return true;
      }
      return false;
    });
  }, [selectedRole, selectedPortalPermIds, rbacPermissions, rbacPortals]);

  const anyModalOpen = Boolean(editor || moveModal || reassignModal || newRoleModal);

  useEffect(() => {
    if (!anyModalOpen) return;
    function onKeyDown(e) {
      if (e.key === "Escape" && !saving && !rbacSaving) {
        setEditor(null);
        setMoveModal(null);
        setReassignModal(null);
        setNewRoleModal(null);
        setModalError("");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyModalOpen, saving, rbacSaving]);

  const currentTabMeta = TABS.find((t) => t.key === activeTab);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (programmesOnly && programLevel !== "All levels" && item.level !== programLevel) return false;
      if (programmesOnly && deliveryMode !== "All modes" && item.deliveryMode !== deliveryMode) return false;
      if (
        programmesOnly &&
        organizationFilter &&
        item.collegeId?.institutionId?._id !== organizationFilter &&
        item.collegeId?.institutionId?.organizationId?._id !== organizationFilter
      ) {
        return false;
      }
      if (!q) return true;
      const title = renderTitle(activeTab, item);
      const values = getAllItemFields(item).map(([, v]) => v);
      return [title, ...values].join(" ").toLowerCase().includes(q);
    });
  }, [items, search, activeTab, programmesOnly, programLevel, deliveryMode, organizationFilter]);

  const activeOrganizations = useMemo(
    () => lookups.organizations.filter((x) => !x.isDeleted),
    [lookups.organizations]
  );
  const activeInstitutions = useMemo(
    () => lookups.institutions.filter((x) => !x.isDeleted),
    [lookups.institutions]
  );
  const activeColleges = useMemo(
    () => lookups.colleges.filter((x) => !x.isDeleted),
    [lookups.colleges]
  );
  const activeProgrammes = useMemo(
    () => lookups.programmes.filter((x) => !x.isDeleted),
    [lookups.programmes]
  );
  const activeSubjects = useMemo(
    () => lookups.subjects.filter((x) => !x.isDeleted),
    [lookups.subjects]
  );
  const facultyList = useMemo(
    () => lookups.users.filter((u) => u.role === "faculty" && !u.isDeleted),
    [lookups.users]
  );
  const allFacultyList = useMemo(
    () => lookups.users.filter((u) => u.role === "faculty"),
    [lookups.users]
  );
  const studentList = useMemo(
    () => lookups.users.filter((u) => u.role === "student" && !u.isDeleted),
    [lookups.users]
  );
  const allStudentList = useMemo(
    () => lookups.users.filter((u) => u.role === "student"),
    [lookups.users]
  );

  function closeModals() {
    if (saving || rbacSaving) return;
    setEditor(null);
    setMoveModal(null);
    setReassignModal(null);
    setNewRoleModal(null);
    setModalError("");
  }

  async function handleCreateRole(e) {
    e.preventDefault();
    if (!newRoleModal) return;
    const name = String(newRoleModal.name || "").trim();
    const rawCode = String(newRoleModal.code || "").trim();
    const code = rawCode || name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!name || !code) {
      setModalError("Role name and code are required.");
      return;
    }
    setModalError("");
    setError("");
    setToast("");
    setRbacSaving(true);
    try {
      const res = await apiCall("/api/rbac/roles", {
        method: "POST",
        body: JSON.stringify({
          code,
          name,
          description: String(newRoleModal.description || "").trim(),
        }),
      });
      const created = res.role || res;
      const rolesList = await loadRbacRoles();
      const createdRole =
        (created?._id && rolesList.find((r) => r._id === created._id)) ||
        rolesList[rolesList.length - 1] ||
        null;
      applySelectedRole(createdRole, rbacPermissions, rbacPortals);
      setNewRoleModal(null);
      setToast("Custom role created.");
    } catch (err) {
      setModalError(err.message);
    } finally {
      setRbacSaving(false);
    }
  }

  async function handleToggleRoleActive(role) {
    setError("");
    setToast("");
    setRbacSaving(true);
    try {
      await apiCall(`/api/rbac/roles/${role._id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !role.isActive }),
      });
      await loadRbacRoles();
      setToast(`Role "${role.name}" ${role.isActive ? "deactivated" : "activated"}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setRbacSaving(false);
    }
  }

  async function handleDeleteRole(role) {
    if (role.isSystem) return;
    if (!window.confirm(`Delete custom role "${role.name}"?`)) return;
    setError("");
    setToast("");
    setRbacSaving(true);
    try {
      await apiCall(`/api/rbac/roles/${role._id}`, { method: "DELETE" });
      const rolesList = await loadRbacRoles();
      if (selectedRoleId === role._id) {
        applySelectedRole(rolesList[0] || null, rbacPermissions, rbacPortals);
      }
      setToast(`Role "${role.name}" deleted.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setRbacSaving(false);
    }
  }

  function togglePortalPermission(portalKey, perm) {
    if (isLockedPortalPermission(selectedRole, portalKey, perm)) return;
    const permId = String(perm._id);
    setSelectedPortalPermIds((prev) => {
      const nextPortal = new Set(prev[portalKey] || []);
      if (nextPortal.has(permId)) nextPortal.delete(permId);
      else nextPortal.add(permId);
      return { ...prev, [portalKey]: nextPortal };
    });
  }

  function togglePortalResourcePermissions(portalKey, perms) {
    const editable = perms.filter(
      (p) => !isLockedPortalPermission(selectedRole, portalKey, p)
    );
    if (editable.length === 0) return;
    setSelectedPortalPermIds((prev) => {
      const nextPortal = new Set(prev[portalKey] || []);
      const allChecked = editable.every((p) => nextPortal.has(String(p._id)));
      for (const p of editable) {
        const id = String(p._id);
        if (allChecked) nextPortal.delete(id);
        else nextPortal.add(id);
      }
      return { ...prev, [portalKey]: nextPortal };
    });
  }

  async function handleSavePermissions() {
    if (!selectedRole) return;

    setError("");
    setToast("");
    setSavingPortal("all");
    try {
      const portalPermissionsPayload = {};
      for (const section of portalSections) {
        const sectionPermIds = new Set(section.permissions.map((p) => String(p._id)));
        const portalSet = selectedPortalPermIds[section.key] || new Set();
        const permissionIds = Array.from(portalSet).filter((id) => sectionPermIds.has(id));

        if (selectedRole.code === "super_admin" && section.key === "admin") {
          const rbacManagePerm = section.permissions.find((p) => p.key === "rbac:manage");
          if (rbacManagePerm && !permissionIds.includes(String(rbacManagePerm._id))) {
            permissionIds.push(String(rbacManagePerm._id));
          }
        }
        portalPermissionsPayload[section.key] = permissionIds;
      }

      const res = await apiCall(`/api/rbac/roles/${selectedRole._id}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ portalPermissions: portalPermissionsPayload }),
      });

      setRbacRoles((prev) =>
        prev.map((role) =>
          role._id === selectedRole._id
            ? {
                ...role,
                portals: res.portals ?? role.portals,
                portalPermissions: res.portalPermissions ?? role.portalPermissions,
                portalPermissionIds: res.portalPermissionIds ?? role.portalPermissionIds,
                permissionCount:
                  typeof res.permissionCount === "number"
                    ? res.permissionCount
                    : role.permissionCount,
              }
            : role
        )
      );

      if (res.portalPermissionIds && typeof res.portalPermissionIds === "object") {
        setSelectedPortalPermIds((prev) => {
          const next = { ...prev };
          for (const section of portalSections) {
            const ids = res.portalPermissionIds[section.key];
            if (Array.isArray(ids)) {
              next[section.key] = new Set(ids.map(String));
            }
          }
          return next;
        });
      }

      setToast(`Permissions saved for "${selectedRole.name}".`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingPortal("");
    }
  }

  const handleAssignUserRole = async (userId, roleId) => {
    if (!roleId) return;
    setError("");
    setToast("");
    setAssigningUserId(userId);
    try {
      await apiCall(`/api/rbac/users/${userId}/role`, {
        method: "PATCH",
        body: JSON.stringify({ roleId }),
      });
      setToast("User RBAC role updated.");
      setReloadTick((n) => n + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setAssigningUserId("");
    }
  };

  useEffect(() => {
    if (activeTab !== "programmes") return;
    const activeProgs = lookups.programmes.filter((p) => !p.isDeleted);
    if (!activeProgs.length) return;
    if (!semesterCycleProgId || !activeProgs.some((p) => p._id === semesterCycleProgId)) {
      setSemesterCycleProgId(activeProgs[0]._id);
    }
  }, [activeTab, lookups.programmes, semesterCycleProgId]);

  const loadSemesterCycle = useCallback(
    async (progId) => {
      if (!progId) {
        setSemesterCycleData(null);
        return;
      }
      setCycleLoading(true);
      try {
        const res = await apiCall(`/api/admin/programmes/${progId}/semester-cycle`);
        setSemesterCycleData(res);
        const sems = Array.isArray(res.activeSemesters) && res.activeSemesters.length
          ? res.activeSemesters
          : [1, 3, 5];
        setStartSemestersInput(sems.join(", "));
        setCycleTotalSemesters(Number(res.totalSemesters || 6));
        setCycleAcademicYear(res.currentAcademicYear || "2026-27");
      } catch {
        const fallback = lookups.programmes.find((p) => p._id === progId);
        if (fallback) {
          const sems = Array.isArray(fallback.activeSemesters) && fallback.activeSemesters.length
            ? fallback.activeSemesters
            : [1, 3, 5];
          setSemesterCycleData({
            programmeId: fallback._id,
            programmeCode: fallback.programmeCode,
            name: fallback.name,
            totalSemesters: fallback.totalSemesters || 6,
            activeSemesters: sems,
            currentAcademicYear: fallback.currentAcademicYear || "2026-27",
            semesterHistory: fallback.semesterHistory || [],
          });
          setStartSemestersInput(sems.join(", "));
          setCycleTotalSemesters(Number(fallback.totalSemesters || 6));
          setCycleAcademicYear(fallback.currentAcademicYear || "2026-27");
        }
      } finally {
        setCycleLoading(false);
      }
    },
    [apiCall, lookups.programmes]
  );

  useEffect(() => {
    if (activeTab !== "programmes" || !semesterCycleProgId) return undefined;
    loadSemesterCycle(semesterCycleProgId);
    return undefined;
  }, [activeTab, semesterCycleProgId, loadSemesterCycle]);

  async function handleSetStartingSemesters(e) {
    e.preventDefault();
    if (!semesterCycleProgId) return;
    const total = Number(cycleTotalSemesters) || 6;
    const parsed = Array.from(
      new Set(
        String(startSemestersInput || "")
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= total)
      )
    );
    if (!parsed.length) {
      setError(`Enter at least one valid semester between 1 and ${total}.`);
      return;
    }
    setError("");
    setToast("");
    setCycleSaving(true);
    try {
      const res = await apiCall(
        `/api/admin/programmes/${semesterCycleProgId}/semester-cycle`,
        {
          method: "PUT",
          body: JSON.stringify({
            activeSemesters: parsed,
            totalSemesters: total,
            currentAcademicYear: String(cycleAcademicYear || "").trim() || "2026-27",
          }),
        }
      );
      setSemesterCycleData(res);
      setToast(`Starting semesters updated to Sem ${parsed.join(", ")}.`);
      refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setCycleSaving(false);
    }
  }

  async function handleAdvanceSemester() {
    if (!semesterCycleProgId) return;
    setError("");
    setToast("");
    setCycleSaving(true);
    try {
      const res = await apiCall(
        `/api/admin/programmes/${semesterCycleProgId}/advance-semester`,
        {
          method: "POST",
          body: JSON.stringify({
            nextAcademicYear: String(nextAcademicYear || "").trim() || undefined,
            promoteStudents: Boolean(promoteStudents),
          }),
        }
      );
      setSemesterCycleData((prev) => ({
        ...(prev || {}),
        ...res,
      }));
      if (Array.isArray(res.activeSemesters)) {
        setStartSemestersInput(res.activeSemesters.join(", "));
      }
      if (res.currentAcademicYear) {
        setCycleAcademicYear(res.currentAcademicYear);
      }
      setNextAcademicYear("");
      const promoMsg = promoteStudents
        ? ` Promoted ${res.promotedCount ?? 0} student(s), ${res.passedOutCount ?? 0} passed out.`
        : "";
      const offCount = (res.offeringsUpdated ?? 0) + (res.offeringsCreated ?? 0);
      const windowMsg =
        res.semesterStartDate && res.semesterEndDate
          ? ` New window: ${String(res.semesterStartDate).slice(0, 10)} to ${String(res.semesterEndDate).slice(0, 10)} (${offCount} offerings).`
          : "";
      setToast(
        `Rotated semesters to Sem ${(res.activeSemesters || []).join(", ")}.${promoMsg}${windowMsg}`
      );
      refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setCycleSaving(false);
    }
  }

  async function handleSoftDelete(id) {
    if (!window.confirm("Soft-delete this record? You can restore it later.")) return false;
    setError("");
    setModalError("");
    setToast("");
    try {
      await apiCall(`${currentTabMeta.endpoint}/${id}`, { method: "DELETE" });
      setToast("Record soft-deleted.");
      setEditor((prev) => (prev?.id === id ? null : prev));
      refreshAll();
      return true;
    } catch (err) {
      setError(err.message);
      setModalError(err.message);
      return false;
    }
  }

  async function handleRestore(id) {
    setError("");
    setModalError("");
    setToast("");
    try {
      await apiCall(`${currentTabMeta.endpoint}/${id}/restore`, { method: "POST" });
      setToast("Record restored.");
      setEditor((prev) => (prev?.id === id ? null : prev));
      refreshAll();
      return true;
    } catch (err) {
      setError(err.message);
      setModalError(err.message);
      return false;
    }
  }

  function handleCardClick(e, item) {
    if (e.target.closest('button, a, input, select, textarea, summary, [role="switch"]')) return;
    openView(item);
  }

  function handleCardKeyDown(e, item) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openView(item);
    }
  }

  function openCreate() {
    const attTimes = getDefaultAttendanceTimes();
    const firstFaculty = facultyList[0]?._id || "";
    const firstStudent = studentList[0]?._id || "";
    const firstProg = activeProgrammes[0]?._id || "";
    const firstSubj = activeSubjects[0]?._id || "";
    const defaults = {
      organizations: { organizationCode: "", name: "" },
      institutions: {
        institutionCode: "",
        name: "",
        organizationId: activeOrganizations[0]?._id || "",
      },
      colleges: {
        collegeCode: "",
        name: "",
        institutionId: activeInstitutions[0]?._id || "",
      },
      users: {
        sapId: "",
        email: "",
        name: "",
        role: "student",
        password: "",
        programmeId: firstProg,
        designation: "",
        phone: "",
        address: "",
      },
      programmes: {
        programmeCode: "",
        name: "",
        hodId: firstFaculty,
        collegeId: activeColleges[0]?._id || "",
        ...(programmesOnly ? { level: "Undergraduate", deliveryMode: "On Campus", credits: 120 } : {}),
      },
      subjects: {
        subjectCode: "",
        syllabusYear: "2026",
        name: "",
        credits: 3,
        isElective: false,
        hasTheory: true,
        hasLab: false,
      },
      offerings: {
        subjectId: firstSubj,
        programmeId: firstProg,
        academicYear: "2026-27",
        semester: 3,
        semesterStartDate: "2026-07-01",
        semesterEndDate: "2026-12-24",
        isActive: true,
      },
      allocations: {
        teacherId: firstFaculty,
        subjectId: firstSubj,
        programmeId: firstProg,
        academicYear: "2026-27",
        semester: 3,
        division: "A",
        batch: "",
        type: "Theory",
      },
      academic: {
        studentId: firstStudent,
        programmeId: firstProg,
        academicYear: "2026-27",
        semester: 3,
        division: "A",
        batch: "A1",
        status: "ACTIVE",
      },
      enrollments: {
        studentId: firstStudent,
        subjectId: firstSubj,
        programmeId: firstProg,
        academicYear: "2026-27",
        semester: 3,
        division: "A",
        batch: "",
        enrollmentType: "REGULAR",
      },
      attendance: {
        subjectId: firstSubj,
        teacherId: firstFaculty,
        markedBy: user?.id || user?._id || "",
        programmeId: firstProg,
        academicYear: "2026-27",
        semester: 3,
        division: "A",
        batch: "",
        type: "Theory",
        hours: attTimes.hours,
        isExtra: false,
        startTime: attTimes.startTime,
        endTime: attTimes.endTime,
        records: [],
      },
      ica: {
        studentId: firstStudent,
        subjectId: firstSubj,
        programmeId: firstProg,
        teacherId: firstFaculty,
        lastModifiedBy: user?.id || user?._id || "",
        examType: "Test1",
        academicYear: "2026-27",
        semester: 3,
        maxMarks: 20,
        marksAwarded: 15,
        status: "PRESENT",
      },
    };
    setModalError("");
    setEditor({ mode: "create", data: defaults[activeTab] || {} });
  }

  function openItemModal(item, mode = "view") {
    const clean = { ...item };
    for (const fk of [
      "organizationId",
      "institutionId",
      "collegeId",
      "programmeId",
      "subjectId",
      "teacherId",
      "studentId",
      "hodId",
      "markedBy",
      "lastModifiedBy",
    ]) {
      if (clean[fk] && typeof clean[fk] === "object") clean[fk] = clean[fk]._id;
    }
    if (clean.semesterStartDate) clean.semesterStartDate = clean.semesterStartDate.slice(0, 10);
    if (clean.semesterEndDate) clean.semesterEndDate = clean.semesterEndDate.slice(0, 10);
    if (activeTab === "attendance") {
      clean.startTime = toDateTimeLocal(clean.startTime);
      clean.endTime = toDateTimeLocal(clean.endTime);
      clean.batch = clean.batch || "";
      clean.records = (clean.records || []).map((r) => ({
        studentId: r.studentId?._id || r.studentId,
        isPresent: Boolean(r.isPresent),
      }));
    }
    if (activeTab === "allocations" || activeTab === "enrollments") {
      clean.batch = clean.batch || "";
    }
    if (activeTab === "users") {
      clean.password = "";
      clean.adminType = clean.adminType || (clean.role === "admin" ? "super_admin" : "");
      clean.organizationId = clean.organizationId || "";
      clean.institutionId = clean.institutionId || "";
      clean.collegeId = clean.collegeId || "";
      clean.programmeId = clean.programmeId || "";
      clean.designation = clean.designation || "";
      clean.phone = clean.phone || "";
      clean.address = clean.address || "";
    }
    if (activeTab === "programmes") {
      clean.hodId = clean.hodId || "";
      clean.collegeId = clean.collegeId || "";
      clean.level = clean.level || "Undergraduate";
      clean.deliveryMode = clean.deliveryMode || "On Campus";
      clean.credits = Number(clean.credits || 120);
    }
    setModalError("");
    setEditor({ mode, id: item._id, data: clean, rawItem: item });
  }

  function openView(item) {
    openItemModal(item, "view");
  }

  function openEdit(item) {
    openItemModal(item, "edit");
  }

  async function submitEditor(e) {
    e.preventDefault();
    if (!editor || editor.mode === "view") return;
    setModalError("");
    setError("");
    setToast("");
    setSaving(true);
    try {
      const payload = buildPayload(activeTab, editor.mode, editor.data, user);
      if (editor.mode === "create") {
        await apiCall(currentTabMeta.endpoint, { method: "POST", body: JSON.stringify(payload) });
        setToast("Created successfully.");
      } else {
        await apiCall(`${currentTabMeta.endpoint}/${editor.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        setToast("Updated successfully.");
      }
      setEditor(null);
      refreshAll();
    } catch (err) {
      setModalError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function submitMoveStudent(e) {
    e.preventDefault();
    setModalError("");
    setError("");
    setToast("");
    if (!String(moveModal.batch || "").trim()) {
      setModalError("Batch is required for student academic records.");
      return;
    }
    setSaving(true);
    try {
      const res = await apiCall("/api/admin/academic-records/move-student", {
        method: "POST",
        body: JSON.stringify({
          recordId: moveModal.recordId,
          programmeId: moveModal.programmeId,
          division: String(moveModal.division || "").trim().toUpperCase(),
          batch: String(moveModal.batch || "").trim().toUpperCase(),
          semester: Number(moveModal.semester),
          academicYear: String(moveModal.academicYear || "").trim(),
          status: moveModal.status,
        }),
      });
      setToast(`Student moved! Synced ${res.syncedEnrollments} enrollment(s).`);
      setMoveModal(null);
      refreshAll();
    } catch (err) {
      setModalError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function submitReassign(e) {
    e.preventDefault();
    setModalError("");
    setError("");
    setToast("");
    if (!reassignModal.teacherId) {
      setModalError("Please select a teacher.");
      return;
    }
    setSaving(true);
    try {
      const res = await apiCall(`/api/admin/allocations/${reassignModal.id}/reassign`, {
        method: "POST",
        body: JSON.stringify({
          teacherId: reassignModal.teacherId,
          syncSessions: Boolean(reassignModal.syncSessions),
        }),
      });
      setToast(`Allocation reassigned! Synced ${res.syncedSessions} session(s).`);
      setReassignModal(null);
      refreshAll();
    } catch (err) {
      setModalError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const editorLookups = useMemo(
    () => ({
      organizations: lookups.organizations,
      institutions: lookups.institutions,
      colleges: lookups.colleges,
      programmes: lookups.programmes,
      subjects: lookups.subjects,
      activeOrganizations,
      activeInstitutions,
      activeColleges,
      activeProgrammes,
      activeSubjects,
      facultyList,
      allFacultyList,
      studentList,
      allStudentList,
      allUsers: lookups.users,
    }),
    [
      lookups,
      activeOrganizations,
      activeInstitutions,
      activeColleges,
      activeProgrammes,
      activeSubjects,
      facultyList,
      allFacultyList,
      studentList,
      allStudentList,
    ]
  );

  return (
    <div className={`admin-page ${programmesOnly ? "programmes-admin-page" : ""}`}>
      {programmesOnly && (
        <header className="programs-heading">
          <div className="programs-heading-title"><span aria-hidden="true">⌂</span><div><h1>Programs</h1><p>{items.filter((item) => !item.isDeleted).length} records in all organizations</p></div></div>
          <div className="programs-heading-actions"><div className="programs-view-toggle"><button type="button" onClick={() => onNavigate?.("/admin/graph")}>♧ &nbsp;Graph</button><button type="button" className={viewMode === "list" ? "selected" : ""} onClick={() => { setViewMode("list"); localStorage.setItem("admin_view_mode", "list"); }}>▤ &nbsp;Table</button><button type="button" className={viewMode === "grid" ? "selected" : ""} onClick={() => { setViewMode("grid"); localStorage.setItem("admin_view_mode", "grid"); }}>▦ &nbsp;Grid</button></div>{canManageActiveTab && <button type="button" className="programs-create-btn" onClick={openCreate}>＋ New program</button>}</div>
        </header>
      )}

      {error && (
        <div className="admin-alert error" role="alert">
          {error}
        </div>
      )}
      {toast && (
        <div className="admin-alert success" role="status">
          {toast}
        </div>
      )}

      <section
        className={`admin-panel ${programmesOnly ? "programs-panel" : ""} ${
          activeTab === "rbac" && canManageRbac && !programmesOnly ? "admin-panel-plain" : ""
        }`}
      >
        {activeTab === "rbac" && canManageRbac && !programmesOnly ? (
          <div className="rbac-layout">
            <div className="rbac-roles-panel">
              <div className="rbac-panel-header">
                <div>
                  <h2 className="rbac-panel-title">Roles</h2>
                  <p className="rbac-panel-sub">Select a role to inspect or edit permissions</p>
                </div>
                <button
                  type="button"
                  className="admin-action-btn"
                  onClick={() => {
                    setModalError("");
                    setNewRoleModal({ code: "", name: "", description: "" });
                  }}
                >
                  + New Role
                </button>
              </div>
              <div className="rbac-role-search-wrap">
                <svg
                  className="rbac-role-search-icon"
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <input
                  type="search"
                  className="rbac-role-search"
                  aria-label="Search roles"
                  placeholder="Search roles..."
                  value={roleSearch}
                  onChange={(e) => setRoleSearch(e.target.value)}
                />
              </div>
              {rbacLoading ? (
                <p className="admin-muted">Loading roles...</p>
              ) : rbacRoles.length === 0 ? (
                <p className="admin-muted">No roles found.</p>
              ) : (
                <div className="rbac-role-list" role="listbox" aria-label="RBAC Roles">
                  {rbacRoles
                    .filter((role) => {
                      const q = roleSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        role.name?.toLowerCase().includes(q) ||
                        role.code?.toLowerCase().includes(q) ||
                        role.description?.toLowerCase().includes(q)
                      );
                    })
                    .map((role) => {
                      const isSelected = role._id === selectedRoleId;
                      const permCount =
                        typeof role.permissionCount === "number"
                          ? role.permissionCount
                          : (role.permissions || []).length;
                      const hasMenuActions = role.code !== "super_admin" || !role.isSystem;
                      return (
                        <div
                          key={role._id}
                          className={`rbac-role-card ${isSelected ? "selected" : ""} ${
                            role.isActive === false ? "inactive" : ""
                          }`}
                        >
                          <div className="rbac-role-card-row">
                            <button
                              type="button"
                              className="rbac-role-select-btn"
                              onClick={() => applySelectedRole(role, rbacPermissions, rbacPortals)}
                              aria-selected={isSelected}
                            >
                              <div className="rbac-role-top">
                                <strong>{role.name}</strong>
                                <span className="rbac-type-pill">
                                  {role.isSystem ? "System" : "Custom"}
                                </span>
                                <span className="rbac-perm-count">{permCount} perms</span>
                              </div>
                              <div className="rbac-role-bottom">
                                {role.description ? (
                                  <p className="rbac-role-desc">{role.description}</p>
                                ) : (
                                  <code className="rbac-role-code">{role.code}</code>
                                )}
                                {(isSelected || role.isActive === false) && (
                                  <span className={`pill ${role.isActive !== false ? "act" : "del"}`}>
                                    {role.isActive !== false ? "Active" : "Inactive"}
                                  </span>
                                )}
                              </div>
                            </button>
                            {hasMenuActions && (
                              <details className="programs-menu rbac-role-menu">
                                <summary aria-label={`Actions for ${role.name}`}>⋮</summary>
                                <div className="programs-menu-list">
                                  {role.code !== "super_admin" && (
                                    <button
                                      type="button"
                                      disabled={rbacSaving}
                                      onClick={() => handleToggleRoleActive(role)}
                                    >
                                      {role.isActive !== false ? "Disable" : "Enable"}
                                    </button>
                                  )}
                                  {!role.isSystem && (
                                    <button
                                      type="button"
                                      className="danger"
                                      disabled={rbacSaving}
                                      onClick={() => handleDeleteRole(role)}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </details>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="rbac-matrix-panel">
              <div className="rbac-panel-header">
                <div>
                  <h2 className="rbac-panel-title">
                    {selectedRole ? `Permissions: ${selectedRole.name}` : "Permission Matrix"}
                  </h2>
                  <p className="rbac-panel-sub">
                    {selectedRole
                      ? `${portalSections.filter((s) =>
                          s.permissions.some(
                            (p) =>
                              (selectedPortalPermIds[s.key] || new Set()).has(String(p._id)) ||
                              isLockedPortalPermission(selectedRole, s.key, p)
                          )
                        ).length} of ${portalSections.length} portals active · Switch tabs to configure each portal`
                      : "Choose a role from the list"}
                  </p>
                </div>
                {selectedRole && portalSections.length > 0 && (
                  <div className="rbac-header-actions">
                    {isRbacDirty && (
                      <span className="rbac-unsaved-pill">Unsaved changes</span>
                    )}
                    <button
                      type="button"
                      className="admin-action-btn rbac-portal-save-btn"
                      disabled={rbacLoading || Boolean(savingPortal)}
                      onClick={handleSavePermissions}
                    >
                      {savingPortal ? "Saving..." : "Save Permissions"}
                    </button>
                    {isRbacDirty && (
                      <button
                        type="button"
                        className="rbac-discard-btn"
                        disabled={rbacLoading || Boolean(savingPortal)}
                        onClick={() => applySelectedRole(selectedRole, rbacPermissions, rbacPortals)}
                      >
                        Discard
                      </button>
                    )}
                  </div>
                )}
              </div>
              {rbacLoading ? (
                <p className="admin-muted">Loading permissions...</p>
              ) : !selectedRole ? (
                <p className="admin-muted">Select a role to configure its permissions.</p>
              ) : portalSections.length === 0 ? (
                <p className="admin-muted">No portal permissions available.</p>
              ) : (() => {
                const activeSection =
                  portalSections.find((s) => s.key === activePortalTab) || portalSections[0];
                const portalSet = selectedPortalPermIds[activeSection.key] || new Set();

                return (
                  <div className="rbac-portal-tabs-wrap">
                    <div
                      className="rbac-portal-tabs"
                      role="tablist"
                      aria-label="Portal permissions"
                    >
                      {portalSections.map((section) => {
                        const isActive = activeSection.key === section.key;
                        const tabSet = selectedPortalPermIds[section.key] || new Set();
                        const tabEnabledCount = section.permissions.filter(
                          (p) =>
                            tabSet.has(String(p._id)) ||
                            isLockedPortalPermission(selectedRole, section.key, p)
                        ).length;
                        const tabTotalCount = section.permissions.length;
                        return (
                          <button
                            key={section.key}
                            id={`rbac-portal-tab-${section.key}`}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-controls={`rbac-portal-panel-${section.key}`}
                            className={`rbac-portal-tab ${isActive ? "active" : ""}`}
                            onClick={() => setActivePortalTab(section.key)}
                          >
                            <span>{section.label}</span>
                            <span
                              className="rbac-portal-tab-count"
                              aria-label={`${tabEnabledCount} of ${tabTotalCount} permissions enabled`}
                            >
                              {tabEnabledCount}/{tabTotalCount}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <section
                      key={activeSection.key}
                      id={`rbac-portal-panel-${activeSection.key}`}
                      role="tabpanel"
                      aria-labelledby={`rbac-portal-tab-${activeSection.key}`}
                      aria-label={activeSection.label}
                      className="rbac-portal-section"
                    >
                      {activeSection.groups.length === 0 ? (
                        <p className="admin-muted">No permissions configured for this portal.</p>
                      ) : (
                        <div className="rbac-matrix-table">
                          <div className="rbac-matrix-thead">
                            <span>Module</span>
                            <span>Permissions &amp; Actions</span>
                            <span className="rbac-col-select">Select All</span>
                          </div>
                          {activeSection.groups.map(({ resource, permissions }) => {
                            const editablePerms = permissions.filter(
                              (p) =>
                                !isLockedPortalPermission(selectedRole, activeSection.key, p)
                            );
                            const allChecked =
                              editablePerms.length > 0 &&
                              editablePerms.every((p) => portalSet.has(String(p._id)));

                            return (
                              <div
                                key={`${activeSection.key}-${resource}`}
                                className="rbac-matrix-row"
                              >
                                <span className="rbac-resource-title">{resource}</span>
                                <div className="rbac-perm-inline">
                                  {permissions.map((perm) => {
                                    const locked = isLockedPortalPermission(
                                      selectedRole,
                                      activeSection.key,
                                      perm
                                    );
                                    const checked =
                                      locked || portalSet.has(String(perm._id));

                                    return (
                                      <label
                                        key={`${activeSection.key}-${perm._id}`}
                                        className={`rbac-perm-checkbox ${locked ? "locked" : ""}`}
                                        title={
                                          locked
                                            ? "Locked for Super Admin so admins cannot lock themselves out"
                                            : perm.description || perm.key
                                        }
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={locked}
                                          onChange={() =>
                                            togglePortalPermission(activeSection.key, perm)
                                          }
                                        />
                                        <span className="rbac-perm-action">{perm.action}</span>
                                        <code className="rbac-perm-key">{perm.key}</code>
                                        {locked && (
                                          <span
                                            className="rbac-lock-badge"
                                            aria-label="Locked"
                                          >
                                            Locked
                                          </span>
                                        )}
                                      </label>
                                    );
                                  })}
                                </div>
                                <div className="rbac-col-select">
                                  {editablePerms.length > 1 ? (
                                    <button
                                      type="button"
                                      className="rbac-select-link"
                                      onClick={() =>
                                        togglePortalResourcePermissions(
                                          activeSection.key,
                                          permissions
                                        )
                                      }
                                    >
                                      {allChecked ? "Clear all" : "Select all"}
                                    </button>
                                  ) : (
                                    <span className="admin-muted">-</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </div>
                );
              })()}
            </div>
          </div>
        ) : (
        <>
        {programmesOnly && (
          <div className="programs-context-bar">
            <div className="programs-context-controls">
              <select
                aria-label="Institute scope"
                value={organizationFilter}
                onChange={(e) => setOrganizationFilter(e.target.value)}
              >
                <option value="">All institutes</option>
                {activeInstitutions.map((institute) => (
                  <option key={institute._id} value={institute._id}>
                    {institute.institutionCode || institute.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Academic year"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
              >
                {["2026-27", "2025-26", "2024-25"].map((year) => (
                  <option key={year} value={year}>
                    Academic Year {year}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setMoreFiltersOpen((open) => !open)}>
                ▽ &nbsp;Filters⌄
              </button>
              <div className="programs-global-search-wrap">
                <input
                  className="programs-global-search"
                  aria-label="Search or jump to"
                  placeholder="⌕  Search or jump to..."
                  onChange={(event) => setSearch(event.target.value)}
                  value={search}
                />
                <kbd>Ctrl K</kbd>
              </div>
            </div>
            <div className="programs-account">
              {user?.name || "Administrator"}
              <small>Admin console</small>
            </div>
          </div>
        )}
        <div className="admin-toolbar">
          <input
            type="search"
            className="admin-search"
            aria-label={`Search ${currentTabMeta.label}`}
            placeholder={`Search ${currentTabMeta.label}...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        {canManageTimetable && (
          <button
            type="button"
            className="admin-action-btn secondary"
            onClick={() => setShowTimetableModal(true)}
          >
            Timetable CSV
          </button>
        )}
          {programmesOnly && <><select className="programs-filter" value={programLevel} onChange={(e) => setProgramLevel(e.target.value)}><option value="All levels">Program Level</option>{["Undergraduate", "Postgraduate", "Diploma"].map((value) => <option key={value}>{value}</option>)}</select><select className="programs-filter" value={deliveryMode} onChange={(e) => setDeliveryMode(e.target.value)}><option value="All modes">Delivery Mode</option>{["On Campus", "Online", "Hybrid"].map((value) => <option key={value}>{value}</option>)}</select><div className="programs-more-wrap"><button type="button" className="programs-filter" onClick={() => setMoreFiltersOpen((open) => !open)}>More filters⌄</button>{moreFiltersOpen && <div className="programs-filter-popover"><label>Include inactive programs<select value={includeDeleted ? "yes" : "no"} onChange={(e) => setIncludeDeleted(e.target.value === "yes")}><option value="no">Active programs</option><option value="yes">Include inactive</option></select></label><button type="button" onClick={() => { setProgramLevel("All levels"); setDeliveryMode("All modes"); setOrganizationFilter(""); setIncludeDeleted(false); }}>Reset filters</button></div>}</div></>}
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => {
                setIncludeDeleted(e.target.checked);
                setError("");
              }}
            />
            Show Soft-Deleted
          </label>
          {canManageActiveTab && (
            <button type="button" className="admin-action-btn" onClick={openCreate}>
              + Add {currentTabMeta.label}
            </button>
          )}
        </div>

        {activeTab === "programmes" && activeProgrammes.length > 0 && (() => {
          const curActive =
            Array.isArray(semesterCycleData?.activeSemesters) &&
            semesterCycleData.activeSemesters.length
              ? semesterCycleData.activeSemesters
              : [1, 3, 5];
          const totalSem = Number(semesterCycleData?.totalSemesters || cycleTotalSemesters || 6);
          const rotationSteps = curActive.map((s) =>
            s >= totalSem ? `Sem ${s} → Passed Out (+ New Sem 1)` : `Sem ${s} → Sem ${s + 1}`
          );
          const historyList = [...(semesterCycleData?.semesterHistory || [])].reverse().slice(0, 5);
          return (
            <div className="semester-cycle-panel">
              <div className="semester-cycle-header">
                <div>
                  <h2 className="semester-cycle-title">Semester Rotation (3-Class Cycle)</h2>
                  <p className="semester-cycle-sub">
                    Configure active semesters and rotate classes at the end of each term.
                  </p>
                </div>
                <select
                  className="semester-cycle-select"
                  aria-label="Select programme for semester rotation"
                  value={semesterCycleProgId}
                  onChange={(e) => setSemesterCycleProgId(e.target.value)}
                >
                  {activeProgrammes.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.programmeCode} — {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {cycleLoading ? (
                <p className="admin-muted">Loading semester cycle...</p>
              ) : (
                <>
                  <div className="semester-cycle-summary">
                    <div className="semester-pills-row">
                      <span className="semester-summary-label">Active Classes:</span>
                      {curActive.map((sem) => (
                        <span key={sem} className="pill act semester-pill">
                          Sem {sem}
                        </span>
                      ))}
                    </div>
                    <div className="semester-meta-badges">
                      <span>
                        Total Semesters: <strong>{totalSem}</strong>
                      </span>
                      <span>
                        Academic Year:{" "}
                        <strong>
                          {semesterCycleData?.currentAcademicYear || cycleAcademicYear}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {canManageActiveTab && (
                  <div className="semester-cycle-grid">
                    <form className="semester-cycle-box" onSubmit={handleSetStartingSemesters}>
                      <h3>Set Starting Semesters</h3>
                      <div className="semester-form-row">
                        <label>
                          Active Semesters (comma-separated)
                          <input
                            value={startSemestersInput}
                            onChange={(e) => setStartSemestersInput(e.target.value)}
                            placeholder="1, 3, 5"
                            required
                          />
                        </label>
                        <label>
                          Total Semesters
                          <input
                            type="number"
                            min={2}
                            max={10}
                            value={cycleTotalSemesters}
                            onChange={(e) => setCycleTotalSemesters(e.target.value)}
                            required
                          />
                        </label>
                        <label>
                          Current Academic Year
                          <input
                            value={cycleAcademicYear}
                            onChange={(e) => setCycleAcademicYear(e.target.value)}
                            placeholder="2026-27"
                            required
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        className="admin-action-btn secondary"
                        disabled={cycleSaving}
                      >
                        {cycleSaving ? "Saving..." : "Set Starting Semesters"}
                      </button>
                    </form>

                    <div className="semester-cycle-box">
                      <h3>End Semester &amp; Rotate (+1)</h3>
                      <p className="semester-rotate-preview">
                        {rotationSteps.join(" · ")}
                      </p>
                      <div className="semester-form-row">
                        <label>
                          Next Academic Year (optional)
                          <input
                            value={nextAcademicYear}
                            onChange={(e) => setNextAcademicYear(e.target.value)}
                            placeholder="e.g. 2027-28"
                          />
                        </label>
                        <label className="semester-checkbox-label">
                          <input
                            type="checkbox"
                            checked={promoteStudents}
                            onChange={(e) => setPromoteStudents(e.target.checked)}
                          />
                          Promote active students
                        </label>
                      </div>
                      <button
                        type="button"
                        className="admin-action-btn"
                        disabled={cycleSaving}
                        onClick={handleAdvanceSemester}
                      >
                        {cycleSaving ? "Rotating..." : "End Semester & Rotate (+1)"}
                      </button>
                    </div>
                  </div>
                  )}

                  {historyList.length > 0 && (
                    <div className="semester-history">
                      <span className="semester-summary-label">Recent Semester History</span>
                      <div className="semester-history-list">
                        {historyList.map((entry, idx) => (
                          <div key={`${entry.changedAt || idx}-${idx}`} className="semester-history-item">
                            <span className={`pill ${entry.action === "ADVANCE" ? "act" : "del"}`}>
                              {entry.action || "UPDATE"}
                            </span>
                            <strong>Sem {(entry.semesters || []).join(", ")}</strong>
                            <span>{entry.academicYear || "—"}</span>
                            <span className="admin-muted">
                              {entry.changedAt ? new Date(entry.changedAt).toLocaleString() : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })()}

        {!programmesOnly && !canAccessTab(activeTab) ? (
          <p className="admin-muted">
            No Admin Portal sections are available for your current permissions.
          </p>
        ) : loading ? (
          <p className="admin-muted">Loading {currentTabMeta.label}...</p>
        ) : !programmesOnly || viewMode === "grid" ? (
          <div className="admin-grid">
            {filteredItems.map((item) => {
              const parentDel = !item.isDeleted && isParentDeleted(activeTab, item);
              const pillCls = item.isDeleted || parentDel ? "del" : "act";
              const label = item.isDeleted
                ? "Soft-Deleted"
                : parentDel
                ? "Parent Deleted"
                : "Active";
              return (
                <div
                  key={item._id}
                  className={`admin-grid-card ${programmesOnly ? "programs-card" : ""} ${item.isDeleted ? "row-deleted" : ""} is-clickable`}
                  onClick={(e) => handleCardClick(e, item)}
                  onKeyDown={(e) => handleCardKeyDown(e, item)}
                  tabIndex={0}
                  role="button"
                >
                  {programmesOnly ? (
                    (() => {
                      const hierarchy = getProgrammeHierarchy(item, lookups);
                      return (
                    <>
                      <div className="programs-card-top">
                        <span className="programs-cap">♧</span>
                        <span className="programs-code">PROGRAM • {item.programmeCode}</span>
                        {canManageActiveTab && (
                          <details className="programs-menu">
                            <summary aria-label={`Actions for ${item.name}`}>⋮</summary>
                            <div className="programs-menu-list">
                              <button type="button" onClick={() => openEdit(item)}>
                                Edit program
                              </button>
                              {!item.isDeleted ? (
                                <button type="button" onClick={() => handleSoftDelete(item._id)}>
                                  Deactivate
                                </button>
                              ) : (
                                <button type="button" onClick={() => handleRestore(item._id)}>
                                  Restore
                                </button>
                              )}
                            </div>
                          </details>
                        )}
                      </div>
                      <h2>{item.name}</h2>
                      <div className="hierarchy-flow">
                        <details open>
                          <summary className="flow-row flow-org">
                            <strong>{hierarchy.orgName}</strong>
                            <small>Organization</small>
                          </summary>
                          <div className="flow-children">
                            <details open>
                              <summary className="flow-row flow-institute">
                                <strong>{hierarchy.instName}</strong>
                                <small>Institute</small>
                              </summary>
                              <div className="flow-children">
                                <details open>
                                  <summary className="flow-row flow-school">
                                    <strong>{hierarchy.schoolName}</strong>
                                    <small>School</small>
                                  </summary>
                                  <div className="flow-children">
                                    <div className="flow-row flow-program">
                                      <strong>{hierarchy.programmeName}</strong>
                                      <small>Programme</small>
                                    </div>
                                  </div>
                                </details>
                              </div>
                            </details>
                          </div>
                        </details>
                      </div>
                      <div className="programs-facts"><div>{item.level || "Undergraduate"}<small>Level</small></div><div>{item.deliveryMode || "On Campus"}<small>Mode</small></div><div>{item.credits ?? 120} Credits<small>Credits</small></div><div>{hierarchy.orgName}<small>Organization</small></div></div>
                      <div className="programs-card-footer"><span title={item._id}>{`PRG-${String(item._id).slice(0, 8)}...`} <button type="button" onClick={() => navigator.clipboard?.writeText(item._id)} aria-label="Copy program ID">▢</button></span><span className="programs-status">{item.isDeleted ? "Inactive" : "Active"}{canManageActiveTab && <button type="button" role="switch" aria-checked={!item.isDeleted} aria-label={`${item.isDeleted ? "Activate" : "Deactivate"} ${item.name}`} onClick={() => item.isDeleted ? handleRestore(item._id) : handleSoftDelete(item._id)} className={`programs-switch ${item.isDeleted ? "off" : ""}`} />}</span></div>
                    </>
                      );
                    })()
                  ) : (
                  <>
                  <div className="admin-grid-header">
                    <strong>{renderTitle(activeTab, item)}</strong>
                    <span className={`pill ${pillCls}`}>{label}</span>
                  </div>
                  <div className="admin-kv-list">
                    {getCardFields(activeTab, item).map(([k, v]) => (
                      <div key={k} className="admin-kv-row">
                        <span className="admin-kv-key">{k}</span>
                        <span className="admin-kv-val">{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="admin-grid-actions">
                    {canManageActiveTab && (
                    <>
                    <button type="button" className="mini-btn" onClick={() => openEdit(item)}>
                      Edit
                    </button>
                    {activeTab === "users" && canManageRbac && !item.isDeleted && (
                      <select
                        className="rbac-user-role-select"
                        aria-label={`Assign RBAC role for ${item.name}`}
                        value={item.roleId?._id || item.roleId || ""}
                        disabled={assigningUserId === item._id}
                        onChange={(e) => handleAssignUserRole(item._id, e.target.value)}
                      >
                        <option value="">Assign RBAC Role...</option>
                        {rbacRoles
                          .filter((r) => !r.isDeleted && r.isActive !== false)
                          .map((r) => (
                            <option key={r._id} value={r._id}>
                              {r.name} ({r.code})
                            </option>
                          ))}
                      </select>
                    )}
                    {activeTab === "academic" && !item.isDeleted && (
                      <button
                        type="button"
                        className="mini-btn accent"
                        onClick={() => {
                          setModalError("");
                          setMoveModal({
                            recordId: item._id,
                            division: item.division,
                            batch: item.batch,
                            semester: item.semester,
                            academicYear: item.academicYear,
                            programmeId: item.programmeId?._id || item.programmeId,
                            status: item.status,
                          });
                        }}
                      >
                        Move Div/Batch
                      </button>
                    )}
                    {activeTab === "allocations" && !item.isDeleted && (
                      <button
                        type="button"
                        className="mini-btn accent"
                        onClick={() => {
                          setModalError("");
                          setReassignModal({
                            id: item._id,
                            teacherId: item.teacherId?._id || item.teacherId,
                            syncSessions: true,
                          });
                        }}
                      >
                        Reassign
                      </button>
                    )}
                    {!item.isDeleted ? (
                      <button
                        type="button"
                        className="mini-btn danger"
                        onClick={() => handleSoftDelete(item._id)}
                      >
                        Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="mini-btn restore"
                        onClick={() => handleRestore(item._id)}
                      >
                        Restore
                      </button>
                    )}
                    </>
                    )}
                  </div>
                  </>
                  )}
                </div>
              );
            })}
            {filteredItems.length === 0 && (
              <p className="admin-muted">No records match your search.</p>
            )}
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Summary</th>
                  <th>Details</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const parentDel = !item.isDeleted && isParentDeleted(activeTab, item);
                  const pillCls = item.isDeleted || parentDel ? "del" : "act";
                  const label = item.isDeleted
                    ? "Soft-Deleted"
                    : parentDel
                    ? "Parent Deleted"
                    : "Active";
                  return (
                    <tr key={item._id} className={item.isDeleted ? "row-deleted" : ""}>
                      <td>
                        <strong>{renderTitle(activeTab, item)}</strong>
                      </td>
                      <td className="cell-details">
                        <div className="admin-kv-list">
                          {getAllItemFields(item).map(([k, v]) => (
                            <div key={k} className="admin-kv-row">
                              <span className="admin-kv-key">{k}</span>
                              <span className="admin-kv-val">{v}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td>
                        <span className={`pill ${pillCls}`}>{label}</span>
                      </td>
                      <td className="cell-actions">
                        {canManageActiveTab && (
                        <>
                        <button type="button" className="mini-btn" onClick={() => openEdit(item)}>
                          Edit
                        </button>
                        {activeTab === "users" && canManageRbac && !item.isDeleted && (
                          <select
                            className="rbac-user-role-select"
                            aria-label={`Assign RBAC role for ${item.name}`}
                            value={item.roleId?._id || item.roleId || ""}
                            disabled={assigningUserId === item._id}
                            onChange={(e) => handleAssignUserRole(item._id, e.target.value)}
                          >
                            <option value="">Assign RBAC Role...</option>
                            {rbacRoles
                              .filter((r) => !r.isDeleted && r.isActive !== false)
                              .map((r) => (
                                <option key={r._id} value={r._id}>
                                  {r.name} ({r.code})
                                </option>
                              ))}
                          </select>
                        )}
                        {activeTab === "academic" && !item.isDeleted && (
                          <button
                            type="button"
                            className="mini-btn accent"
                            onClick={() => {
                              setModalError("");
                              setMoveModal({
                                recordId: item._id,
                                division: item.division,
                                batch: item.batch,
                                semester: item.semester,
                                academicYear: item.academicYear,
                                programmeId: item.programmeId?._id || item.programmeId,
                                status: item.status,
                              });
                            }}
                          >
                            Move Div/Batch
                          </button>
                        )}
                        {activeTab === "allocations" && !item.isDeleted && (
                          <button
                            type="button"
                            className="mini-btn accent"
                            onClick={() => {
                              setModalError("");
                              setReassignModal({
                                id: item._id,
                                teacherId: item.teacherId?._id || item.teacherId,
                                syncSessions: true,
                              });
                            }}
                          >
                            Reassign
                          </button>
                        )}
                        {!item.isDeleted ? (
                          <button
                            type="button"
                            className="mini-btn danger"
                            onClick={() => handleSoftDelete(item._id)}
                          >
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="mini-btn restore"
                            onClick={() => handleRestore(item._id)}
                          >
                            Restore
                          </button>
                        )}
                        </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={4} className="admin-muted">
                      No records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {!loading && paginationMeta.total > 0 && (paginationMeta.hasMore || items.length < paginationMeta.total) && (
          <div ref={loadMoreRef} className="admin-pagination">
            <span className="admin-pagination-info">
              Showing {items.length} of {paginationMeta.total} records
            </span>
            {loadingMore && (
              <span className="admin-pagination-info">Loading more...</span>
            )}
          </div>
        )}
        </>
        )}
      </section>

      {newRoleModal && (
        <div className="admin-modal-backdrop" onClick={closeModals}>
          <form
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rbac-new-role-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateRole}
          >
            <h2 id="rbac-new-role-title">New Custom Role</h2>
            <div className="form-grid">
              <label>
                Role Name
                <input
                  value={newRoleModal.name}
                  onChange={(e) =>
                    setNewRoleModal((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="e.g. Exam Coordinator"
                  required
                />
              </label>
              <label>
                Role Code
                <input
                  value={newRoleModal.code}
                  onChange={(e) =>
                    setNewRoleModal((prev) => ({ ...prev, code: e.target.value }))
                  }
                  placeholder="e.g. exam_coordinator (auto if blank)"
                />
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Description
                <input
                  value={newRoleModal.description}
                  onChange={(e) =>
                    setNewRoleModal((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder="Optional description of this role's responsibilities"
                />
              </label>
            </div>
            {modalError && (
              <div className="admin-alert error modal-error" role="alert">
                {modalError}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="admin-action-btn secondary"
                onClick={closeModals}
                disabled={rbacSaving}
              >
                Cancel
              </button>
              <button type="submit" className="admin-action-btn" disabled={rbacSaving}>
                {rbacSaving ? "Creating..." : "Create Role"}
              </button>
            </div>
          </form>
        </div>
      )}

      {editor && (() => {
        const modalHierarchy = getItemHierarchyTrail(activeTab, editor.data, lookups, editor.rawItem);
        return (
        <div className="admin-modal-backdrop" onClick={closeModals}>
          <form
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-editor-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitEditor}
          >
            <HierarchyAncestry chain={modalHierarchy} />
            <h2 id="admin-editor-title">
              {editor.mode === "create"
                ? "Add"
                : editor.mode === "view"
                  ? "View"
                  : "Edit"}{" "}
              {currentTabMeta.label}
            </h2>
            {editor.mode === "view" ? (
              <ReadOnlyFields
                tab={activeTab}
                item={editor.rawItem || editor.data}
                lookups={editorLookups}
              />
            ) : (
              <EditorFields
                tab={activeTab}
                data={editor.data}
                mode={editor.mode}
                setData={(d) => setEditor((prev) => ({ ...prev, data: d }))}
                lookups={editorLookups}
                isSuperAdmin={isSuperAdmin}
              />
            )}
            {modalError && (
              <div className="admin-alert error modal-error" role="alert">
                {modalError}
              </div>
            )}
            <div className="modal-actions">
              {editor.mode !== "create" && canManageActiveTab && (
                !editor.data?.isDeleted ? (
                  <button
                    type="button"
                    className="admin-action-btn danger modal-delete-btn"
                    onClick={() => handleSoftDelete(editor.id)}
                    disabled={saving}
                  >
                    Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    className="admin-action-btn restore modal-delete-btn"
                    onClick={() => handleRestore(editor.id)}
                    disabled={saving}
                  >
                    Restore
                  </button>
                )
              )}
              {editor.mode === "view" ? (
                <>
                  <button
                    key="close-btn"
                    type="button"
                    className="admin-action-btn secondary"
                    onClick={closeModals}
                  >
                    Close
                  </button>
                  {canManageActiveTab && (
                    <button
                      key="edit-btn"
                      type="button"
                      className="admin-action-btn"
                      onClick={() => {
                        setModalError("");
                        setEditor((prev) => (prev ? { ...prev, mode: "edit" } : prev));
                      }}
                    >
                      Edit
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    key="cancel-btn"
                    type="button"
                    className="admin-action-btn secondary"
                    onClick={closeModals}
                    disabled={saving}
                  >
                    Cancel
                  </button>
                  <button key="save-btn" type="submit" className="admin-action-btn" disabled={saving}>
                    {saving ? "Saving..." : "Save"}
                  </button>
                </>
              )}
            </div>
          </form>
        </div>
        );
      })()}

      {moveModal && (
        <div className="admin-modal-backdrop" onClick={closeModals}>
          <form
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-move-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitMoveStudent}
          >
            <h2 id="admin-move-title">Move Student (Auto-Syncs Enrollments)</h2>
            <div className="form-grid">
              <label>
                Programme
                <select
                  value={moveModal.programmeId}
                  onChange={(e) => setMoveModal({ ...moveModal, programmeId: e.target.value })}
                  required
                >
                  {withCurrentOption(lookups.programmes, moveModal.programmeId, "Programme").map(
                    (p) => (
                      <option key={p._id} value={p._id}>
                        {p._fallbackLabel || optionLabel(p, `${p.programmeCode} — ${p.name}`)}
                      </option>
                    )
                  )}
                </select>
              </label>
              <label>
                Division
                <input
                  value={moveModal.division}
                  onChange={(e) =>
                    setMoveModal({ ...moveModal, division: e.target.value.toUpperCase() })
                  }
                  required
                />
              </label>
              <label>
                Batch
                <input
                  value={moveModal.batch}
                  onChange={(e) =>
                    setMoveModal({ ...moveModal, batch: e.target.value.toUpperCase() })
                  }
                  required
                />
              </label>
              <label>
                Semester
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={moveModal.semester}
                  onChange={(e) => setMoveModal({ ...moveModal, semester: Number(e.target.value) })}
                  required
                />
              </label>
              <label>
                Academic Year
                <input
                  value={moveModal.academicYear}
                  placeholder="YYYY-YY"
                  onChange={(e) => setMoveModal({ ...moveModal, academicYear: e.target.value })}
                  required
                />
              </label>
              <label>
                Status
                <select
                  value={moveModal.status}
                  onChange={(e) => setMoveModal({ ...moveModal, status: e.target.value })}
                >
                  {["ACTIVE", "PASSED_OUT", "DETAINED", "DROPPED"].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {modalError && (
              <div className="admin-alert error modal-error" role="alert">
                {modalError}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="admin-action-btn secondary"
                onClick={closeModals}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" className="admin-action-btn" disabled={saving}>
                {saving ? "Moving..." : "Move & Sync"}
              </button>
            </div>
          </form>
        </div>
      )}

      {reassignModal && (
        <div className="admin-modal-backdrop" onClick={closeModals}>
          <form
            className="admin-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-reassign-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitReassign}
          >
            <h2 id="admin-reassign-title">Reassign Allocation Teacher</h2>
            <div className="form-grid">
              <label>
                New Teacher
                <select
                  value={reassignModal.teacherId}
                  onChange={(e) =>
                    setReassignModal({ ...reassignModal, teacherId: e.target.value })
                  }
                  required
                >
                  <option value="" disabled>
                    Select Teacher
                  </option>
                  {facultyList.map((f) => (
                    <option key={f._id} value={f._id}>
                      {f.name} ({f.sapId})
                    </option>
                  ))}
                </select>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={reassignModal.syncSessions}
                  onChange={(e) =>
                    setReassignModal({ ...reassignModal, syncSessions: e.target.checked })
                  }
                />
                Also reassign existing Attendance Sessions
              </label>
            </div>
            {modalError && (
              <div className="admin-alert error modal-error" role="alert">
                {modalError}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="admin-action-btn secondary"
                onClick={closeModals}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" className="admin-action-btn" disabled={saving}>
                {saving ? "Reassigning..." : "Reassign"}
              </button>
            </div>
          </form>
        </div>
      )}
      {showTimetableModal && (
        <TimetableUploadModal token={token} onClose={() => setShowTimetableModal(false)} />
      )}
    </div>
  );
}

function ReadOnlyFields({ tab, item, lookups }) {
  const fields = getAllItemFields(item || {});
  const records = tab === "attendance" && Array.isArray(item?.records) ? item.records : [];
  return (
    <div className="hg-drawer-section">
      <span className="hg-section-label">Read-only details</span>
      <div className="hg-fields-list">
        {fields.map(([k, v]) => (
          <div key={k} className="hg-field-row">
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}   
      </div>
      {records.length > 0 && (
        <div className="attendance-records-editor">
          <div className="attendance-records-title">
            Student Attendance ({records.filter((r) => Boolean(r.isPresent)).length}/{records.length})
          </div>
          <div className="attendance-records-list">
            {records.map((rec, idx) => {
              const sid = rec.studentId?._id || rec.studentId;
              const stu =
                typeof rec.studentId === "object" && rec.studentId?.sapId
                  ? rec.studentId
                  : lookups.allUsers.find((s) => s._id === sid);
              const label = stu ? `${stu.sapId} — ${stu.name}` : `Unknown Student (${sid})`;
              return (
                <div key={sid || idx} className="attendance-record-row">
                  <span className="attendance-student-name">{label}</span>
                  <span className={`pill ${rec.isPresent ? "act" : "del"}`}>
                    {rec.isPresent ? "Present" : "Absent"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function EditorFields({ tab, data, mode, setData, lookups, isSuperAdmin = false }) {
  const [studentToAdd, setStudentToAdd] = useState("");
  const upd = (k, v) => setData({ ...data, [k]: v });

  const orgOptions =
    mode === "create"
      ? lookups.activeOrganizations
      : withCurrentOption(lookups.organizations, data.organizationId, "Organization");
  const instOptions =
    mode === "create"
      ? lookups.activeInstitutions
      : withCurrentOption(lookups.institutions, data.institutionId, "Institution");
  const collegeOptions =
    mode === "create"
      ? lookups.activeColleges
      : withCurrentOption(lookups.colleges, data.collegeId, "College");
  const progOptions =
    mode === "create"
      ? lookups.activeProgrammes
      : withCurrentOption(lookups.programmes, data.programmeId, "Programme");
  const subjectOptions =
    mode === "create"
      ? lookups.activeSubjects
      : withCurrentOption(lookups.subjects, data.subjectId, "Subject");
  const facultyOptions =
    mode === "create"
      ? lookups.facultyList
      : withCurrentOption(lookups.allFacultyList, data.hodId || data.teacherId, "Faculty");
  const teacherOptions =
    mode === "create"
      ? lookups.facultyList
      : withCurrentOption(lookups.allFacultyList, data.teacherId, "Faculty");
  const studentOptions =
    mode === "create"
      ? lookups.studentList
      : withCurrentOption(lookups.allStudentList, data.studentId, "Student");

  if (tab === "users") {
    const isAdmin = data.role === "admin";
    const isFaculty = data.role === "faculty";
    return (
      <div className="form-grid">
        <label>
          SAP ID
          <input
            value={data.sapId || ""}
            onChange={(e) => upd("sapId", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
        <label>
          Email
          <input
            type="email"
            value={data.email || ""}
            onChange={(e) => upd("email", e.target.value)}
            required
          />
        </label>
        <label>
          Role
          <select
            value={data.role || "student"}
            onChange={(e) => {
              const nextRole = e.target.value;
              setData({
                ...data,
                role: nextRole,
                adminType: nextRole === "admin" ? data.adminType || "super_admin" : "",
                designation: nextRole === "faculty" ? data.designation || "" : "",
              });
            }}
          >
            <option value="student">student</option>
            <option value="faculty">faculty</option>
            {isSuperAdmin && <option value="admin">admin</option>}
          </select>
        </label>
        {isSuperAdmin && isAdmin && (
          <label>
            Admin Type
            <select
              value={data.adminType || "super_admin"}
              onChange={(e) =>
                setData({
                  ...data,
                  adminType: e.target.value,
                  organizationId: "",
                  institutionId: "",
                  collegeId: "",
                })
              }
            >
              <option value="super_admin">super_admin</option>
              <option value="org_admin">org_admin</option>
              <option value="institute_admin">institute_admin</option>
              <option value="college_admin">college_admin</option>
            </select>
          </label>
        )}
        {isSuperAdmin && isAdmin && data.adminType === "org_admin" && (
          <label>
            Organization Scope
            <select
              value={data.organizationId || ""}
              onChange={(e) => upd("organizationId", e.target.value)}
              required
            >
              <option value="">Select Organization</option>
              {(lookups.organizations || []).map((o) => (
                <option key={o._id} value={o._id}>
                  {o.organizationCode} — {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {isSuperAdmin && isAdmin && data.adminType === "institute_admin" && (
          <label>
            Institute Scope
            <select
              value={data.institutionId || ""}
              onChange={(e) => upd("institutionId", e.target.value)}
              required
            >
              <option value="">Select Institute</option>
              {(lookups.institutions || []).map((i) => (
                <option key={i._id} value={i._id}>
                  {i.institutionCode} — {i.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {isSuperAdmin && isAdmin && data.adminType === "college_admin" && (
          <label>
            College Scope
            <select
              value={data.collegeId || ""}
              onChange={(e) => upd("collegeId", e.target.value)}
              required
            >
              <option value="">Select College</option>
              {(lookups.colleges || []).map((c) => (
                <option key={c._id} value={c._id}>
                  {c.collegeCode} — {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Programme
          <select
            value={data.programmeId || ""}
            onChange={(e) => upd("programmeId", e.target.value)}
            required={!isAdmin}
          >
            <option value="">{isAdmin ? "None (Admin)" : "Select Programme (required)"}</option>
            {progOptions.map((p) => (
              <option key={p._id} value={p._id}>
                {p._fallbackLabel || optionLabel(p, p.programmeCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Designation
          <input
            value={isFaculty ? data.designation || "" : ""}
            onChange={(e) => upd("designation", e.target.value)}
            disabled={!isFaculty}
            required={isFaculty}
            placeholder={isFaculty ? "e.g. Assistant Professor" : "Faculty only"}
          />
        </label>
        <label>
          Phone
          <input value={data.phone || ""} onChange={(e) => upd("phone", e.target.value)} />
        </label>
        <label>
          Address
          <input value={data.address || ""} onChange={(e) => upd("address", e.target.value)} />
        </label>
        <label>
          {mode === "create" ? "Password" : "New Password (optional)"}
          <input
            type="password"
            minLength={6}
            value={data.password || ""}
            onChange={(e) => upd("password", e.target.value)}
            required={mode === "create"}
            placeholder={mode === "edit" ? "Leave blank to keep current" : "Min 6 characters"}
          />
        </label>
        {mode === "edit" && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={data.isActive !== false}
              onChange={(e) => upd("isActive", e.target.checked)}
            />
            Account Enabled
          </label>
        )}
      </div>
    );
  }

  if (tab === "organizations") {
    return (
      <div className="form-grid">
        <label>
          Code
          <input
            value={data.organizationCode || ""}
            onChange={(e) => upd("organizationCode", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
      </div>
    );
  }

  if (tab === "institutions") {
    return (
      <div className="form-grid">
        <label>
          Code
          <input
            value={data.institutionCode || ""}
            onChange={(e) => upd("institutionCode", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
        <label>
          Organization
          <select
            value={data.organizationId || ""}
            onChange={(e) => upd("organizationId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Organization
            </option>
            {orgOptions.map((o) => (
              <option key={o._id} value={o._id}>
                {o._fallbackLabel || optionLabel(o, `${o.organizationCode} — ${o.name}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }

  if (tab === "colleges") {
    return (
      <div className="form-grid">
        <label>
          Code
          <input
            value={data.collegeCode || ""}
            onChange={(e) => upd("collegeCode", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
        <label>
          Institution
          <select
            value={data.institutionId || ""}
            onChange={(e) => upd("institutionId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Institution
            </option>
            {instOptions.map((i) => (
              <option key={i._id} value={i._id}>
                {i._fallbackLabel || optionLabel(i, `${i.institutionCode} — ${i.name}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }

  if (tab === "programmes") {
    return (
      <div className="form-grid">
        <label>
          Code
          <input
            value={data.programmeCode || ""}
            onChange={(e) => upd("programmeCode", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
        {data.level !== undefined && <><label>Program Level<select value={data.level} onChange={(e) => upd("level", e.target.value)}>{["Undergraduate", "Postgraduate", "Diploma"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Delivery Mode<select value={data.deliveryMode} onChange={(e) => upd("deliveryMode", e.target.value)}>{["On Campus", "Online", "Hybrid"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Credits<input type="number" min="1" value={data.credits} onChange={(e) => upd("credits", Number(e.target.value))} /></label></>}
        <label>
          College
          <select
            value={data.collegeId || ""}
            onChange={(e) => upd("collegeId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select College (required)
            </option>
            {collegeOptions.map((c) => (
              <option key={c._id} value={c._id}>
                {c._fallbackLabel || optionLabel(c, `${c.collegeCode} — ${c.name}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          HOD
          <select
            value={data.hodId || ""}
            onChange={(e) => upd("hodId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select HOD (required)
            </option>
            {facultyOptions.map((f) => (
              <option key={f._id} value={f._id}>
                {f._fallbackLabel || optionLabel(f, `${f.name} (${f.sapId})`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }

  if (tab === "subjects") {
    return (
      <div className="form-grid">
        <label>
          Code
          <input
            value={data.subjectCode || ""}
            onChange={(e) => upd("subjectCode", e.target.value)}
            required
          />
        </label>
        <label>
          Syllabus Year
          <input
            value={data.syllabusYear || ""}
            onChange={(e) => upd("syllabusYear", e.target.value)}
            required
          />
        </label>
        <label>
          Name
          <input
            value={data.name || ""}
            onChange={(e) => upd("name", e.target.value)}
            required
          />
        </label>
        <label>
          Credits
          <input
            type="number"
            min={1}
            max={10}
            value={data.credits ?? 3}
            onChange={(e) => upd("credits", Number(e.target.value))}
            required
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(data.isElective)}
            onChange={(e) => upd("isElective", e.target.checked)}
          />
          Elective
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(data.hasTheory)}
            onChange={(e) => upd("hasTheory", e.target.checked)}
          />
          Has Theory
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(data.hasLab)}
            onChange={(e) => upd("hasLab", e.target.checked)}
          />
          Has Lab
        </label>
      </div>
    );
  }

  if (tab === "offerings") {
    return (
      <div className="form-grid">
        <label>
          Subject
          <select
            value={data.subjectId || ""}
            onChange={(e) => upd("subjectId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Subject
            </option>
            {subjectOptions.map((s) => (
              <option key={s._id} value={s._id}>
                {s._fallbackLabel || optionLabel(s, `${s.subjectCode} (${s.syllabusYear})`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Programme
          <select
            value={data.programmeId || ""}
            onChange={(e) => upd("programmeId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Programme
            </option>
            {progOptions.map((p) => (
              <option key={p._id} value={p._id}>
                {p._fallbackLabel || optionLabel(p, p.programmeCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Academic Year
          <input
            value={data.academicYear || ""}
            placeholder="YYYY-YY"
            onChange={(e) => upd("academicYear", e.target.value)}
            required
          />
        </label>
        <label>
          Semester
          <input
            type="number"
            min={1}
            max={16}
            value={data.semester ?? 3}
            onChange={(e) => upd("semester", Number(e.target.value))}
            required
          />
        </label>
        <label>
          Start Date
          <input
            type="date"
            value={data.semesterStartDate || ""}
            onChange={(e) => upd("semesterStartDate", e.target.value)}
            required
          />
        </label>
        <label>
          End Date
          <input
            type="date"
            value={data.semesterEndDate || ""}
            onChange={(e) => upd("semesterEndDate", e.target.value)}
            required
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(data.isActive)}
            onChange={(e) => upd("isActive", e.target.checked)}
          />
          Active
        </label>
      </div>
    );
  }

  if (tab === "allocations") {
    const isTheory = (data.type || "Theory") === "Theory";
    return (
      <div className="form-grid">
        <label>
          Teacher
          <select
            value={data.teacherId || ""}
            onChange={(e) => upd("teacherId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Teacher
            </option>
            {teacherOptions.map((f) => (
              <option key={f._id} value={f._id}>
                {f._fallbackLabel || optionLabel(f, `${f.name} (${f.sapId})`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Subject
          <select
            value={data.subjectId || ""}
            onChange={(e) => upd("subjectId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Subject
            </option>
            {subjectOptions.map((s) => (
              <option key={s._id} value={s._id}>
                {s._fallbackLabel || optionLabel(s, s.subjectCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Programme
          <select
            value={data.programmeId || ""}
            onChange={(e) => upd("programmeId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Programme
            </option>
            {progOptions.map((p) => (
              <option key={p._id} value={p._id}>
                {p._fallbackLabel || optionLabel(p, p.programmeCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Academic Year
          <input
            value={data.academicYear || ""}
            placeholder="YYYY-YY"
            onChange={(e) => upd("academicYear", e.target.value)}
            required
          />
        </label>
        <label>
          Semester
          <input
            type="number"
            min={1}
            max={16}
            value={data.semester ?? 3}
            onChange={(e) => upd("semester", Number(e.target.value))}
            required
          />
        </label>
        <label>
          Division
          <input
            value={data.division || ""}
            onChange={(e) => upd("division", e.target.value.toUpperCase())}
            required
          />
        </label>
        <label>
          Type
          <select
            value={data.type || "Theory"}
            onChange={(e) => {
              const nextType = e.target.value;
              setData({
                ...data,
                type: nextType,
                batch: nextType === "Theory" ? "" : data.batch || "",
              });
            }}
          >
            <option value="Theory">Theory</option>
            <option value="Lab">Lab</option>
          </select>
        </label>
        <label>
          Batch
          <input
            value={isTheory ? "" : data.batch || ""}
            onChange={(e) => upd("batch", e.target.value.toUpperCase())}
            disabled={isTheory}
            required={!isTheory}
            placeholder={isTheory ? "All batches (stored as null)" : "e.g. A1"}
          />
        </label>
      </div>
    );
  }

  if (tab === "academic" || tab === "enrollments") {
    const isAcademic = tab === "academic";
    return (
      <div className="form-grid">
        <label>
          Student
          <select
            value={data.studentId || ""}
            onChange={(e) => upd("studentId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Student
            </option>
            {studentOptions.map((s) => (
              <option key={s._id} value={s._id}>
                {s._fallbackLabel || optionLabel(s, `${s.sapId} — ${s.name}`)}
              </option>
            ))}
          </select>
        </label>
        {!isAcademic && (
          <label>
            Subject
            <select
              value={data.subjectId || ""}
              onChange={(e) => upd("subjectId", e.target.value)}
              required
            >
              <option value="" disabled>
                Select Subject
              </option>
              {subjectOptions.map((s) => (
                <option key={s._id} value={s._id}>
                  {s._fallbackLabel || optionLabel(s, s.subjectCode)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Programme
          <select
            value={data.programmeId || ""}
            onChange={(e) => upd("programmeId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Programme
            </option>
            {progOptions.map((p) => (
              <option key={p._id} value={p._id}>
                {p._fallbackLabel || optionLabel(p, p.programmeCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Academic Year
          <input
            value={data.academicYear || ""}
            placeholder="YYYY-YY"
            onChange={(e) => upd("academicYear", e.target.value)}
            required
          />
        </label>
        <label>
          Semester
          <input
            type="number"
            min={1}
            max={16}
            value={data.semester ?? 3}
            onChange={(e) => upd("semester", Number(e.target.value))}
            required
          />
        </label>
        <label>
          Division
          <input
            value={data.division || ""}
            onChange={(e) => upd("division", e.target.value.toUpperCase())}
            required
          />
        </label>
        <label>
          Batch
          <input
            value={data.batch || ""}
            onChange={(e) => upd("batch", e.target.value.toUpperCase())}
            required={isAcademic}
            placeholder={isAcademic ? "e.g. A1" : "Optional (blank for theory)"}
          />
        </label>
        {isAcademic ? (
          <label>
            Status
            <select
              value={data.status || "ACTIVE"}
              onChange={(e) => upd("status", e.target.value)}
            >
              {["ACTIVE", "PASSED_OUT", "DETAINED", "DROPPED"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Type
            <select
              value={data.enrollmentType || "REGULAR"}
              onChange={(e) => upd("enrollmentType", e.target.value)}
            >
              {["REGULAR", "ELECTIVE", "BACKLOG"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    );
  }

  if (tab === "attendance") {
    const isTheory = (data.type || "Theory") === "Theory";
    const records = data.records || [];
    const addedIds = new Set(records.map((r) => r.studentId?._id || r.studentId));
    const availableStudents = lookups.studentList.filter((s) => !addedIds.has(s._id));

    const handleTimeChange = (field, value) => {
      const next = { ...data, [field]: value };
      const computed = calcHoursBetween(next.startTime, next.endTime);
      if (computed !== null) next.hours = computed;
      setData(next);
    };

    const addStudentRecord = () => {
      if (!studentToAdd || addedIds.has(studentToAdd)) return;
      upd("records", [...records, { studentId: studentToAdd, isPresent: true }]);
      setStudentToAdd("");
    };

    const addProgrammeStudents = () => {
      const matching = lookups.studentList.filter(
        (s) =>
          !addedIds.has(s._id) &&
          (!data.programmeId || (s.programmeId?._id || s.programmeId) === data.programmeId)
      );
      if (matching.length === 0) return;
      upd("records", [
        ...records,
        ...matching.map((s) => ({ studentId: s._id, isPresent: true })),
      ]);
    };

    return (
      <div className="form-grid">
        <label>
          Teacher
          <select
            value={data.teacherId || ""}
            onChange={(e) => upd("teacherId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Teacher
            </option>
            {teacherOptions.map((f) => (
              <option key={f._id} value={f._id}>
                {f._fallbackLabel || optionLabel(f, `${f.name} (${f.sapId})`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Subject
          <select
            value={data.subjectId || ""}
            onChange={(e) => upd("subjectId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Subject
            </option>
            {subjectOptions.map((s) => (
              <option key={s._id} value={s._id}>
                {s._fallbackLabel || optionLabel(s, s.subjectCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Programme
          <select
            value={data.programmeId || ""}
            onChange={(e) => upd("programmeId", e.target.value)}
            required
          >
            <option value="" disabled>
              Select Programme
            </option>
            {progOptions.map((p) => (
              <option key={p._id} value={p._id}>
                {p._fallbackLabel || optionLabel(p, p.programmeCode)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Academic Year
          <input
            value={data.academicYear || ""}
            placeholder="YYYY-YY"
            onChange={(e) => upd("academicYear", e.target.value)}
            required
          />
        </label>
        <label>
          Semester
          <input
            type="number"
            min={1}
            max={16}
            value={data.semester ?? 3}
            onChange={(e) => upd("semester", Number(e.target.value))}
            required
          />
        </label>
        <label>
          Division
          <input
            value={data.division || ""}
            onChange={(e) => upd("division", e.target.value.toUpperCase())}
            required
          />
        </label>
        <label>
          Type
          <select
            value={data.type || "Theory"}
            onChange={(e) => {
              const nextType = e.target.value;
              setData({
                ...data,
                type: nextType,
                batch: nextType === "Theory" ? "" : data.batch || "",
              });
            }}
          >
            <option value="Theory">Theory</option>
            <option value="Lab">Lab</option>
          </select>
        </label>
        <label>
          Batch
          <input
            value={isTheory ? "" : data.batch || ""}
            onChange={(e) => upd("batch", e.target.value.toUpperCase())}
            disabled={isTheory}
            required={!isTheory}
            placeholder={isTheory ? "All batches (stored as null)" : "e.g. A1"}
          />
        </label>
        <label>
          Start Time
          <input
            type="datetime-local"
            value={data.startTime || ""}
            onChange={(e) => handleTimeChange("startTime", e.target.value)}
            required
          />
        </label>
        <label>
          End Time
          <input
            type="datetime-local"
            value={data.endTime || ""}
            onChange={(e) => handleTimeChange("endTime", e.target.value)}
            required
          />
        </label>
        <label>
          Hours (auto)
          <input
            type="number"
            min={0.5}
            step={0.25}
            value={data.hours ?? 1}
            onChange={(e) => upd("hours", Number(e.target.value))}
            required
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(data.isExtra)}
            onChange={(e) => upd("isExtra", e.target.checked)}
          />
          Extra Lecture
        </label>
        <div className="attendance-records-editor">
          <div className="attendance-records-title">
            Student Attendance ({records.filter((r) => Boolean(r.isPresent)).length}/{records.length})
          </div>
          <div className="attendance-add-row">
            <select
              aria-label="Select student to add"
              value={studentToAdd}
              onChange={(e) => setStudentToAdd(e.target.value)}
            >
              <option value="">Select student to add...</option>
              {availableStudents.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.sapId} — {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="mini-btn accent"
              onClick={addStudentRecord}
              disabled={!studentToAdd}
            >
              + Add
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={addProgrammeStudents}
              disabled={availableStudents.length === 0}
            >
              Add Programme Students
            </button>
          </div>
          {records.length === 0 ? (
            <p className="admin-muted">No student records yet. Add at least one student above.</p>
          ) : (
            <div className="attendance-records-list">
              {records.map((rec, idx) => {
                const sid = rec.studentId?._id || rec.studentId;
                const stu = lookups.allUsers.find((s) => s._id === sid);
                const label = stu
                  ? optionLabel(stu, `${stu.sapId} — ${stu.name}`)
                  : `Unknown Student (${sid})`;
                const setPresent = (isPresent) => {
                  const next = records.map((r, i) => (i === idx ? { ...r, isPresent } : r));
                  upd("records", next);
                };
                const removeRec = () => {
                  upd(
                    "records",
                    records.filter((_, i) => i !== idx)
                  );
                };
                return (
                  <div key={sid || idx} className="attendance-record-row">
                    <span className="attendance-student-name">{label}</span>
                    <div className="attendance-status-btns">
                      <button
                        type="button"
                        aria-pressed={Boolean(rec.isPresent)}
                        className={`att-status-btn ${rec.isPresent ? "present active" : ""}`}
                        onClick={() => setPresent(true)}
                      >
                        Present
                      </button>
                      <button
                        type="button"
                        aria-pressed={!rec.isPresent}
                        className={`att-status-btn ${!rec.isPresent ? "absent active" : ""}`}
                        onClick={() => setPresent(false)}
                      >
                        Absent
                      </button>
                      <button
                        type="button"
                        className="mini-btn danger"
                        aria-label={`Remove ${label}`}
                        onClick={removeRec}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const isAbsent = data.status === "ABSENT";
  return (
    <div className="form-grid">
      <label>
        Student
        <select
          value={data.studentId || ""}
          onChange={(e) => upd("studentId", e.target.value)}
          required
        >
          <option value="" disabled>
            Select Student
          </option>
          {studentOptions.map((s) => (
            <option key={s._id} value={s._id}>
              {s._fallbackLabel || optionLabel(s, `${s.sapId} — ${s.name}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Subject
        <select
          value={data.subjectId || ""}
          onChange={(e) => upd("subjectId", e.target.value)}
          required
        >
          <option value="" disabled>
            Select Subject
          </option>
          {subjectOptions.map((s) => (
            <option key={s._id} value={s._id}>
              {s._fallbackLabel || optionLabel(s, s.subjectCode)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Programme
        <select
          value={data.programmeId || ""}
          onChange={(e) => upd("programmeId", e.target.value)}
          required
        >
          <option value="" disabled>
            Select Programme
          </option>
          {progOptions.map((p) => (
            <option key={p._id} value={p._id}>
              {p._fallbackLabel || optionLabel(p, p.programmeCode)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Teacher
        <select
          value={data.teacherId || ""}
          onChange={(e) => upd("teacherId", e.target.value)}
          required
        >
          <option value="" disabled>
            Select Teacher
          </option>
          {teacherOptions.map((f) => (
            <option key={f._id} value={f._id}>
              {f._fallbackLabel || optionLabel(f, `${f.name} (${f.sapId})`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Academic Year
        <input
          value={data.academicYear || ""}
          placeholder="YYYY-YY"
          onChange={(e) => upd("academicYear", e.target.value)}
          required
        />
      </label>
      <label>
        Semester
        <input
          type="number"
          min={1}
          max={16}
          value={data.semester ?? 3}
          onChange={(e) => upd("semester", Number(e.target.value))}
          required
        />
      </label>
      <label>
        Exam Type
        <select
          value={data.examType || "Test1"}
          onChange={(e) => upd("examType", e.target.value)}
        >
          {["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab"].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <label>
        Status
        <select
          value={data.status || "PRESENT"}
          onChange={(e) => {
            const nextStatus = e.target.value;
            setData({
              ...data,
              status: nextStatus,
              marksAwarded: nextStatus === "ABSENT" ? null : data.marksAwarded ?? "",
            });
          }}
        >
          <option value="PRESENT">PRESENT</option>
          <option value="ABSENT">ABSENT</option>
        </select>
      </label>
      <label>
        Max Marks
        <input
          type="number"
          min={1}
          value={data.maxMarks ?? 20}
          onChange={(e) => upd("maxMarks", Number(e.target.value))}
          required
        />
      </label>
      <label>
        Marks Awarded
        <input
          type="number"
          min={0}
          max={data.maxMarks ?? 20}
          step="0.5"
          disabled={isAbsent}
          required={!isAbsent}
          value={isAbsent ? "" : data.marksAwarded ?? ""}
          placeholder={isAbsent ? "N/A (Absent)" : "0 to max"}
          onChange={(e) =>
            upd("marksAwarded", e.target.value === "" ? "" : Number(e.target.value))
          }
        />
      </label>
    </div>
  );
}

export default AdminPage;
