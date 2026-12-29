import { useCallback, useEffect, useMemo, useState } from "react";
import TimetableUploadModal from "../components/TimetableUploadModal";
import { canAnyInPortal, canInPortal } from "../utils/rbac";
import "./AdminHierarchy.css";

function TierIcon({ tier }) {
  if (tier === "year") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
    );
  }
  if (tier === "org") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
        <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
        <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
        <path d="M10 6h4M10 10h4M10 14h4M10 18h4" />
      </svg>
    );
  }
  if (tier === "inst") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="5" rx="1" />
        <rect x="3" y="16" width="6" height="5" rx="1" />
        <rect x="15" y="16" width="6" height="5" rx="1" />
        <path d="M12 8v4M6 16v-4h12v4" />
      </svg>
    );
  }
  if (tier === "college") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 21h18M4 10h16M6 10v11M10 10v11M14 10v11M18 10v11M12 3l9 7H3z" />
      </svg>
    );
  }
  if (tier === "prog") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
        <path d="M6 12v5c3 3 9 3 12 0v-5" />
      </svg>
    );
  }
  if (tier === "teacher") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function ChevronIcon({ open }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)", transition: "transform .15s" }}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function formatAuditDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatRelativeTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.floor(hrs / 24);
  if (days < 365) return `${days} day${days === 1 ? "" : "s"} ago`;
  return `${(days / 365).toFixed(1)} years ago`;
}

function AdminHierarchy({ user, token, onNavigate }) {
  const canManageHierarchy = canInPortal(user, "hierarchy:manage", "admin");
  const canManageUsers = canInPortal(user, "users:manage", "admin");
  const canManageTimetable = canInPortal(user, "timetable:manage", "admin");
  const canViewProgrammes = canAnyInPortal(
    user,
    ["hierarchy:read", "hierarchy:manage", "timetable:manage"],
    "admin"
  );
  const scopeType =
    user?.role === "admin"
      ? user?.adminType || "super_admin"
      : user?.organizationId
        ? "org_admin"
        : user?.institutionId
          ? "institute_admin"
          : user?.collegeId || user?.programmeId
            ? "college_admin"
            : null;
  const isSuperAdmin = user?.role === "admin" && scopeType === "super_admin";

  const [showTimetableModal, setShowTimetableModal] = useState(false);
  const [organizations, setOrganizations] = useState([]);
  const [academicYears, setAcademicYears] = useState([]);
  const [childrenByKey, setChildrenByKey] = useState({});
  const [paginationByKey, setPaginationByKey] = useState({});
  const [loadingKeys, setLoadingKeys] = useState({});
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [orgFilter, setOrgFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [expanded, setExpanded] = useState({});
  const [selectedNode, setSelectedNode] = useState(null);
  const [drawerTab, setDrawerTab] = useState("details");
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [remark, setRemark] = useState("");
  const [remarkSaved, setRemarkSaved] = useState(false);

  const loadGraph = useCallback(() => {
    setLoading(true);
    setError("");
    setChildrenByKey({});
    setPaginationByKey({});
    setLoadingKeys({});
    setExpanded({});
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/hierarchy/children?tier=root&limit=50&skip=0", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to load hierarchy (${res.status})`);
        if (!active) return;
        const items = data.items || [];
        setOrganizations(items);
        setAcademicYears(data.academicYears || []);
        setPaginationByKey({
          "year:root": {
            hasMore: Boolean(data.hasMore),
            total: data.total ?? items.length,
            nextSkip: data.nextSkip ?? items.length,
          },
        });
        setExpanded({});
        setError("");
      } catch (err) {
        if (!active) return;
        setError(err.message || "Unable to load hierarchy.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, reloadTick]);

  const fetchChildren = useCallback(
    async (tier, parentId, nodeKey, yrOrOpts = yearFilter) => {
      const opts =
        typeof yrOrOpts === "object" && yrOrOpts !== null
          ? yrOrOpts
          : { yr: yrOrOpts, skip: 0, append: false };
      const { yr = yearFilter, skip = 0, append = false } = opts;
      if (!tier || (!parentId && tier !== "root") || loadingKeys[nodeKey]) return [];
      setLoadingKeys((prev) => ({ ...prev, [nodeKey]: true }));
      try {
        const params = new URLSearchParams({ tier, limit: "50", skip: String(skip) });
        if (parentId) params.set("parentId", parentId);
        if (tier === "prog" && yr) params.set("academicYear", yr);
        const res = await fetch(`/api/admin/hierarchy/children?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to load children (${res.status})`);
        const items = data.items || [];
        if (tier === "root") {
          setOrganizations((prev) => (append ? [...prev, ...items] : items));
        } else {
          setChildrenByKey((prev) => ({
            ...prev,
            [nodeKey]: append ? [...(prev[nodeKey] || []), ...items] : items,
          }));
        }
        setPaginationByKey((prev) => ({
          ...prev,
          [nodeKey]: {
            hasMore: Boolean(data.hasMore),
            total: data.total ?? items.length,
            nextSkip: data.nextSkip ?? skip + items.length,
          },
        }));
        return items;
      } catch (err) {
        setError(err.message || "Unable to load node children.");
        return [];
      } finally {
        setLoadingKeys((prev) => ({ ...prev, [nodeKey]: false }));
      }
    },
    [token, yearFilter, loadingKeys]
  );

  function renderLoadMore(tier, parentId, nodeKey, loadedCount) {
    const pg = paginationByKey[nodeKey];
    if (!pg?.hasMore) return null;
    const busy = Boolean(loadingKeys[nodeKey]);
    return (
      <div className="hg-load-more-wrap">
        <button
          type="button"
          className="hg-load-more-btn"
          disabled={busy}
          onClick={() =>
            fetchChildren(tier, parentId, nodeKey, {
              skip: pg.nextSkip,
              append: true,
            })
          }
        >
          {busy ? "Loading more..." : `Load more (${loadedCount} of ${pg.total})`}
        </button>
      </div>
    );
  }

  const searchTerms = useMemo(
    () => search.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [search]
  );

  const matchesTerms = useCallback(
    (parts) => {
      if (searchTerms.length === 0) return true;
      const hay = parts.filter(Boolean).join(" ").toLowerCase();
      return searchTerms.every((t) => hay.includes(t));
    },
    [searchTerms]
  );

  const visibleOrgs = useMemo(() => {
    return organizations.filter((o) => {
      if (orgFilter && o.id !== orgFilter) return false;
      if (searchTerms.length === 0) return true;
      if (matchesTerms([o.code, o.name])) return true;
      // Also keep org visible if any already-loaded descendant matches
      const insts = childrenByKey[`org:${o.id}`] || [];
      return insts.some((i) => {
        if (matchesTerms([o.code, o.name, i.code, i.name])) return true;
        const cols = childrenByKey[`inst:${i.id}`] || [];
        return cols.some((c) => {
          if (matchesTerms([o.code, o.name, i.code, i.name, c.code, c.name])) return true;
          const progs = childrenByKey[`college:${c.id}`] || [];
          return progs.some((p) => {
            if (matchesTerms([o.code, o.name, i.code, i.name, c.code, c.name, p.code, p.name])) return true;
            const offs = childrenByKey[`prog:${p.id}`] || [];
            return offs.some((off) => {
              if (
                matchesTerms([
                  o.code,
                  o.name,
                  i.code,
                  i.name,
                  c.code,
                  c.name,
                  p.code,
                  p.name,
                  off.subjectCode,
                  off.subjectName,
                  `sem ${off.semester}`,
                  off.academicYear,
                ])
              ) {
                return true;
              }
              const allocs = childrenByKey[`off:${off.id}`] || [];
              return allocs.some((al) =>
                matchesTerms([
                  o.code,
                  o.name,
                  i.code,
                  i.name,
                  c.code,
                  c.name,
                  p.code,
                  p.name,
                  off.subjectCode,
                  off.subjectName,
                  al.teacherName,
                  al.teacherSapId,
                  `div ${al.division}`,
                  al.batch,
                  al.type,
                ])
              );
            });
          });
        });
      });
    });
  }, [organizations, orgFilter, searchTerms, matchesTerms, childrenByKey]);

  function toggleNode(key, tier, parentId) {
    const nextOpen = !expanded[key];
    setExpanded((prev) => ({ ...prev, [key]: nextOpen }));
    if (nextOpen && tier && parentId && childrenByKey[key] === undefined) {
      fetchChildren(tier, parentId, key);
    }
  }

  function openDrawer(tierKey, item) {
    const nodeId = item.id || item.teacherId || item.subjectCode;
    setSelectedNode({ tierKey, item });
    setDrawerTab("details");
    setIsEditing(false);
    setCopiedKey("");
    setRemarkSaved(false);
    setRemark(localStorage.getItem(`hierarchy_remark:${tierKey}:${nodeId}`) || "");
    if (tierKey === "org" || tierKey === "inst" || tierKey === "college" || tierKey === "prog") {
      setEditForm({ code: item.code || "", name: item.name || "" });
    } else if (tierKey === "subject") {
      setEditForm({
        academicYear: item.academicYear || "",
        semester: item.semester ?? "",
      });
    } else if (tierKey === "teacher") {
      setEditForm({
        name: item.teacherName || item.name || "",
        email: item.teacherEmail || "",
        designation: item.teacherDesignation || "",
        phone: item.teacherPhone || "",
      });
    } else {
      setEditForm({});
    }
  }

  function copyText(key, text) {
    if (!text) return;
    navigator.clipboard?.writeText(String(text)).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 1400);
  }

  function saveRemark() {
    if (!selectedNode) return;
    const nodeId = selectedNode.item.id || selectedNode.item.teacherId;
    localStorage.setItem(`hierarchy_remark:${selectedNode.tierKey}:${nodeId}`, remark);
    setRemarkSaved(true);
    setTimeout(() => setRemarkSaved(false), 1800);
  }

  function getDrawerEndpoint(tierKey, item) {
    if (tierKey === "org") return `/api/admin/organizations/${item.id}`;
    if (tierKey === "inst") return `/api/admin/institutions/${item.id}`;
    if (tierKey === "college") return `/api/admin/colleges/${item.id}`;
    if (tierKey === "prog") return `/api/admin/programmes/${item.id}`;
    if (tierKey === "subject") return `/api/admin/offerings/${item.id}`;
    if (tierKey === "teacher") return `/api/admin/users/${item.teacherId || item.id}`;
    return null;
  }

  function canModifyTier(tierKey) {
    if (!canManageHierarchy) return false;
    if (tierKey === "teacher" && !canManageUsers) return false;
    if (scopeType === "super_admin") return true;
    if (scopeType === "org_admin") return tierKey !== "org";
    if (scopeType === "institute_admin") return tierKey !== "org" && tierKey !== "inst";
    if (scopeType === "college_admin") {
      return tierKey !== "org" && tierKey !== "inst" && tierKey !== "college";
    }
    return false;
  }

  async function saveDrawerEdit(e) {
    e.preventDefault();
    if (!selectedNode || !canModifyTier(selectedNode.tierKey)) return;
    const { tierKey, item } = selectedNode;
    const url = getDrawerEndpoint(tierKey, item);
    if (!url) return;

    let body = {};
    if (tierKey === "org" || tierKey === "inst" || tierKey === "college" || tierKey === "prog") {
      const codeField = {
        org: "organizationCode",
        inst: "institutionCode",
        college: "collegeCode",
        prog: "programmeCode",
      }[tierKey];
      body = {
        [codeField]: String(editForm.code || "").trim().toUpperCase(),
        name: String(editForm.name || "").trim(),
      };
    } else if (tierKey === "subject") {
      body = {
        academicYear: String(editForm.academicYear || "").trim(),
        semester: Number(editForm.semester),
      };
    } else if (tierKey === "teacher") {
      body = {
        name: String(editForm.name || "").trim(),
        email: String(editForm.email || "").trim(),
        designation: String(editForm.designation || "").trim(),
        phone: String(editForm.phone || "").trim(),
      };
    }

    setSaving(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to update (${res.status})`);
      setSelectedNode((prev) =>
        prev
          ? {
              ...prev,
              item: {
                ...prev.item,
                ...(editForm.code !== undefined ? { code: editForm.code.trim().toUpperCase() } : {}),
                ...(editForm.name !== undefined
                  ? tierKey === "teacher"
                    ? { teacherName: editForm.name.trim(), name: editForm.name.trim() }
                    : { name: editForm.name.trim() }
                  : {}),
                ...(editForm.academicYear !== undefined ? { academicYear: editForm.academicYear.trim() } : {}),
                ...(editForm.semester !== undefined ? { semester: Number(editForm.semester) } : {}),
              },
            }
          : prev
      );
      setIsEditing(false);
      loadGraph();
    } catch (err) {
      setError(err.message || "Unable to save changes.");
    } finally {
      setSaving(false);
    }
  }

  async function softDeleteSelected() {
    if (!selectedNode || !canModifyTier(selectedNode.tierKey)) return;
    const { tierKey, item } = selectedNode;
    const url = getDrawerEndpoint(tierKey, item);
    if (!url) return;
    if (!window.confirm(`Soft-delete ${item.name || item.subjectName || item.teacherName}?`)) return;

    setSaving(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to soft-delete (${res.status})`);
      setSelectedNode(null);
      loadGraph();
    } catch (err) {
      setError(err.message || "Unable to soft-delete record.");
    } finally {
      setSaving(false);
    }
  }

  function getDrawerMeta(sel) {
    if (!sel) return null;
    const { tierKey, item } = sel;
    const orgs = organizations;
    const insts = Object.entries(childrenByKey)
      .filter(([k]) => k.startsWith("org:"))
      .flatMap(([, v]) => v);
    const cols = Object.entries(childrenByKey)
      .filter(([k]) => k.startsWith("inst:"))
      .flatMap(([, v]) => v);
    const progs = Object.entries(childrenByKey)
      .filter(([k]) => k.startsWith("college:"))
      .flatMap(([, v]) => v);
    const offs = Object.entries(childrenByKey)
      .filter(([k]) => k.startsWith("prog:"))
      .flatMap(([, v]) => v);

    const tierLabelMap = {
      org: "organization",
      inst: "institute",
      college: "school",
      prog: "programme",
      subject: "course",
      teacher: "faculty",
    };

    const title =
      item.name || item.subjectName || item.teacherName || item.code || "Record";
    const code = item.code || item.subjectCode || item.teacherSapId || "";
    const semanticLabelMap = {
      org: "orgId",
      inst: "instId",
      college: "collegeId",
      prog: "programId",
      subject: "offeringId",
      teacher: "sapId",
    };
    const semanticId = item.teacherSapId || item.code || item.id;
    const mongoId = item.id || item.teacherId;

    // Build Ancestry Chain (root first)
    const chain = [];
    const addAnc = (tk, node) => {
      if (!node) return;
      chain.unshift({
        tierKey: tk,
        tierLabel: tierLabelMap[tk],
        name: node.name || node.subjectName || node.teacherName || node.code,
        item: node,
      });
    };

    addAnc(tierKey, item);
    if (tierKey === "inst") {
      addAnc("org", orgs.find((o) => o.id === item.organizationId));
    } else if (tierKey === "college") {
      const inst = insts.find((i) => i.id === item.institutionId);
      addAnc("inst", inst);
      if (inst) addAnc("org", orgs.find((o) => o.id === inst.organizationId));
    } else if (tierKey === "prog") {
      const col = cols.find((c) => c.id === item.collegeId);
      addAnc("college", col);
      const inst = col ? insts.find((i) => i.id === col.institutionId) : null;
      addAnc("inst", inst);
      if (inst) addAnc("org", orgs.find((o) => o.id === inst.organizationId));
    } else if (tierKey === "subject") {
      const prog = progs.find((p) => p.id === item.programmeId);
      addAnc("prog", prog);
      const col = prog ? cols.find((c) => c.id === prog.collegeId) : null;
      addAnc("college", col);
      const inst = col ? insts.find((i) => i.id === col.institutionId) : null;
      addAnc("inst", inst);
      if (inst) addAnc("org", orgs.find((o) => o.id === inst.organizationId));
    } else if (tierKey === "teacher") {
      const off = offs.find((o) => o.programmeId === item.programmeId && o.subjectId === item.subjectId);
      if (off) addAnc("subject", off);
      const prog = progs.find((p) => p.id === (item.programmeId || off?.programmeId));
      addAnc("prog", prog);
      const col = prog ? cols.find((c) => c.id === prog.collegeId) : null;
      addAnc("college", col);
      const inst = col ? insts.find((i) => i.id === col.institutionId) : null;
      addAnc("inst", inst);
      if (inst) addAnc("org", orgs.find((o) => o.id === inst.organizationId));
    }

    // Build Fields
    let fields = [];
    if (tierKey === "org") {
      fields = [
        ["Org Code", item.code],
        ["Org Name", item.name],
        ["Institutes", item.institutions?.length ?? 0],
        ["Programmes", item.programmeCount ?? 0],
      ];
    } else if (tierKey === "inst") {
      const parentOrg = orgs.find((o) => o.id === item.organizationId);
      fields = [
        ["parentOrgId", parentOrg?.code || item.organizationId],
        ["Inst Code", item.code],
        ["Inst Name", item.name],
        ["Parent Org Code", parentOrg?.code || "—"],
      ];
    } else if (tierKey === "college") {
      const parentInst = insts.find((i) => i.id === item.institutionId);
      fields = [
        ["parentInstId", parentInst?.code || item.institutionId],
        ["School Code", item.code],
        ["School Name", item.name],
        ["Programmes", item.programmes?.length ?? 0],
      ];
    } else if (tierKey === "prog") {
      const parentCol = cols.find((c) => c.id === item.collegeId);
      fields = [
        ["School", parentCol?.name || parentCol?.code || "—"],
        ["Programme Code", item.code],
        ["Programme Name", item.name],
        ["Level", item.level || "—"],
        ["Delivery Mode", item.deliveryMode || "—"],
        ["Credits", item.credits ?? "—"],
      ];
    } else if (tierKey === "subject") {
      const prog = progs.find((p) => p.id === item.programmeId);
      fields = [
        ["Programme", prog?.code || "—"],
        ["Subject Code", item.subjectCode],
        ["Subject Name", item.subjectName],
        ["Academic Year", item.academicYear || "—"],
        ["Semester", item.semester ?? "—"],
      ];
    } else if (tierKey === "teacher") {
      fields = [
        ["SAP ID", item.teacherSapId],
        ["Name", item.teacherName],
        ["Division", item.division],
        ["Batch", item.batch],
        ["Type", item.type],
        ["Email", item.teacherEmail || "—"],
      ];
    }

    // Build Connections
    let connections = [];
    if (tierKey === "org") {
      connections = insts
        .filter((i) => i.organizationId === item.id)
        .map((i) => ({ tierKey: "inst", label: `${i.name} (${i.code})`, item: i }));
    } else if (tierKey === "inst") {
      connections = cols
        .filter((c) => c.institutionId === item.id)
        .map((c) => ({ tierKey: "college", label: `${c.name} (${c.code})`, item: c }));
    } else if (tierKey === "college") {
      connections = progs
        .filter((p) => p.collegeId === item.id)
        .map((p) => ({ tierKey: "prog", label: `${p.name} (${p.code})`, item: p }));
    } else if (tierKey === "prog") {
      connections = offs
        .filter((o) => o.programmeId === item.id)
        .map((o) => ({ tierKey: "subject", label: `${o.subjectCode} · ${o.subjectName}`, item: o }));
    } else if (tierKey === "subject") {
      const allocs = childrenByKey[`off:${item.id}`] || item.allocations || [];
      connections = allocs.map((al) => ({
        tierKey: "teacher",
        label: `${al.teacherName} (${al.teacherSapId}) — Div ${al.division}`,
        item: al,
      }));
    }

    const isActive =
      tierKey === "subject" ? Boolean(item.isActive) : !item.isDeleted;

    return {
      tierKey,
      tierLabel: tierLabelMap[tierKey] || tierKey,
      title,
      code,
      semanticLabel: semanticLabelMap[tierKey] || "id",
      semanticId,
      mongoId,
      chain,
      fields,
      connections,
      connectionCount: item.offeringCount ?? connections.length,
      createdAt: item.createdAt || item.teacherCreatedAt,
      updatedAt: item.updatedAt || item.teacherUpdatedAt,
      isActive,
    };
  }

  async function toggleOfferingActive(off) {
    if (!canModifyTier("subject")) return;
    const nextActive = !off.isActive;
    const progKey = `prog:${off.programmeId}`;
    setChildrenByKey((prev) => ({
      ...prev,
      [progKey]: (prev[progKey] || []).map((o) =>
        o.id === off.id ? { ...o, isActive: nextActive } : o
      ),
    }));
    setSelectedNode((prev) =>
      prev && prev.tierKey === "subject" && prev.item.id === off.id
        ? { ...prev, item: { ...prev.item, isActive: nextActive } }
        : prev
    );
    try {
      const res = await fetch(`/api/admin/offerings/${off.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to update offering (${res.status})`);
    } catch (err) {
      setError(err.message || "Unable to update offering status.");
      setChildrenByKey((prev) => ({
        ...prev,
        [progKey]: (prev[progKey] || []).map((o) =>
          o.id === off.id ? { ...o, isActive: !nextActive } : o
        ),
      }));
    }
  }

  function expandAll() {
    const next = { "year:root": true };
    organizations.forEach((o) => {
      next[`org:${o.id}`] = true;
      if (childrenByKey[`org:${o.id}`] === undefined) fetchChildren("org", o.id, `org:${o.id}`);
    });
    Object.entries(childrenByKey).forEach(([k, list]) => {
      next[k] = true;
      if (k.startsWith("org:")) {
        list.forEach((i) => {
          next[`inst:${i.id}`] = true;
          if (childrenByKey[`inst:${i.id}`] === undefined) fetchChildren("inst", i.id, `inst:${i.id}`);
        });
      } else if (k.startsWith("inst:")) {
        list.forEach((c) => {
          next[`college:${c.id}`] = true;
          if (childrenByKey[`college:${c.id}`] === undefined) fetchChildren("college", c.id, `college:${c.id}`);
        });
      } else if (k.startsWith("college:")) {
        list.forEach((p) => {
          next[`prog:${p.id}`] = true;
          if (childrenByKey[`prog:${p.id}`] === undefined) fetchChildren("prog", p.id, `prog:${p.id}`);
        });
      } else if (k.startsWith("prog:")) {
        list.forEach((o) => {
          next[`off:${o.id}`] = true;
          if (childrenByKey[`off:${o.id}`] === undefined) fetchChildren("subject", o.id, `off:${o.id}`);
        });
      }
    });
    setExpanded(next);
  }

  function collapseAll() {
    setExpanded({});
  }

  const isOpen = (key) => Boolean(expanded[key]);

  return (
    <div className="hg-page">
      <header className="hg-header">
        <div className="hg-title-block">
          <span className="hg-title-icon" aria-hidden="true">
            <TierIcon tier="org" />
          </span>
          <div>
            <h1>Academic Hierarchy</h1>
            <p>
              {organizations.length > 0
                ? `${organizations.length} organization(s) loaded · click any node to fetch its children`
                : "Organization, institute, school, programme, and subject offering tree"}
            </p>
          </div>
        </div>
        <div className="hg-header-actions">
          {canManageTimetable && (
            <button type="button" className="hg-btn secondary" onClick={() => setShowTimetableModal(true)}>
              Timetable CSV
            </button>
          )}
          <button type="button" className="hg-btn secondary" onClick={() => onNavigate?.("/admin/graph")}>
            Relationship Graph
          </button>
          {!isSuperAdmin && canViewProgrammes && (
            <button type="button" className="hg-btn secondary" onClick={() => onNavigate?.("/admin/program")}>
              Programmes
            </button>
          )}
          <button type="button" className="hg-btn primary" onClick={loadGraph} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      {error && (
        <div className="hg-alert" role="alert">
          <span>{error}</span>
          <button type="button" onClick={loadGraph}>
            Retry
          </button>
        </div>
      )}

      <section className="hg-panel">
        <div className="hg-toolbar">
          <input
            type="search"
            className="hg-search"
            aria-label="Search hierarchy"
            placeholder="Search organizations, institutes, schools, programmes, or subjects..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter by organization"
            className="hg-select"
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
          >
            <option value="">All organizations</option>
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by academic year"
            className="hg-select"
            value={yearFilter}
            onChange={(e) => {
              const yr = e.target.value;
              setYearFilter(yr);
              setChildrenByKey((prev) => {
                const next = {};
                for (const [k, v] of Object.entries(prev)) {
                  if (!k.startsWith("prog:") && !k.startsWith("off:")) next[k] = v;
                }
                return next;
              });
              Object.keys(expanded).forEach((k) => {
                if (expanded[k] && k.startsWith("prog:")) {
                  fetchChildren("prog", k.slice(5), k, yr);
                }
              });
            }}
          >
            <option value="">All academic years</option>
            {academicYears.map((y) => (
              <option key={y} value={y}>
                Academic Year {y}
              </option>
            ))}
          </select>
          <div className="hg-expand-actions">
            <button type="button" className="hg-link-btn" onClick={expandAll}>
              Expand all
            </button>
            <button type="button" className="hg-link-btn" onClick={collapseAll}>
              Collapse all
            </button>
          </div>
        </div>

        <div className="hg-tree-viewport">
          {loading ? (
            <p className="hg-empty">Loading hierarchy...</p>
          ) : visibleOrgs.length === 0 ? (
            <p className="hg-empty">No hierarchy records match your current filters.</p>
          ) : (
            <div className="hg-tree">
              <div className="hg-node-wrap">
                <div className="hg-row hg-row-root tier-year">
                  <button
                    type="button"
                    className="hg-chevron-btn"
                    aria-expanded={isOpen("year:root")}
                    aria-label="Toggle Academic Year"
                    onClick={() => toggleNode("year:root")}
                  >
                    <ChevronIcon open={isOpen("year:root")} />
                  </button>
                  <span className="hg-row-icon">
                    <TierIcon tier="year" />
                  </span>
                  <button
                    type="button"
                    className="hg-row-title"
                    onClick={() => toggleNode("year:root")}
                  >
                    {yearFilter ? `Academic Year ${yearFilter}` : "Academic Year 2026–2027"}
                  </button>
                  <span className="hg-pill">
                    {yearFilter ? `AY ${yearFilter}` : "AY 2026-27"}
                  </span>
                </div>

                {isOpen("year:root") && (
                  <div className="hg-children hg-children-root">
                    {visibleOrgs.map((org) => {
                      const orgKey = `org:${org.id}`;
                      const orgOpen = isOpen(orgKey);
                      const insts = childrenByKey[orgKey] || [];
                      return (
                        <div key={org.id} className="hg-node-wrap">
                          <div className="hg-row tier-org">
                            <button
                              type="button"
                              className="hg-chevron-btn"
                              aria-expanded={orgOpen}
                              aria-label={`Toggle ${org.name}`}
                              onClick={() => toggleNode(orgKey, "org", org.id)}
                            >
                              <ChevronIcon open={orgOpen} />
                            </button>
                            <span className="hg-row-icon">
                              <TierIcon tier="org" />
                            </span>
                            <button
                              type="button"
                              className="hg-row-title"
                              onClick={() => openDrawer("org", org)}
                            >
                              {org.name}
                            </button>
                            <span className="hg-pill">Org: {org.code}</span>
                          </div>

                          {orgOpen && (
                            <div className="hg-children">
                              {loadingKeys[orgKey] ? (
                                <div className="hg-loading-row">Loading institutes...</div>
                              ) : insts.length === 0 ? (
                                <div className="hg-loading-row">No institutes</div>
                              ) : (
                                insts.map((inst) => {
                                  const instKey = `inst:${inst.id}`;
                                  const instOpen = isOpen(instKey);
                                  const cols = childrenByKey[instKey] || [];
                                  return (
                                    <div key={inst.id} className="hg-node-wrap">
                                      <div className="hg-row tier-inst">
                                        <button
                                          type="button"
                                          className="hg-chevron-btn"
                                          aria-expanded={instOpen}
                                          aria-label={`Toggle ${inst.name}`}
                                          onClick={() => toggleNode(instKey, "inst", inst.id)}
                                        >
                                          <ChevronIcon open={instOpen} />
                                        </button>
                                        <span className="hg-row-icon">
                                          <TierIcon tier="inst" />
                                        </span>
                                        <button
                                          type="button"
                                          className="hg-row-title"
                                          onClick={() => openDrawer("inst", inst)}
                                        >
                                          {inst.name}
                                        </button>
                                        <span className="hg-pill">{inst.code}</span>
                                      </div>

                                      {instOpen && (
                                        <div className="hg-children">
                                          {loadingKeys[instKey] ? (
                                            <div className="hg-loading-row">Loading schools...</div>
                                          ) : cols.length === 0 ? (
                                            <div className="hg-loading-row">No schools</div>
                                          ) : (
                                            cols.map((col) => {
                                              const colKey = `college:${col.id}`;
                                              const colOpen = isOpen(colKey);
                                              const progs = childrenByKey[colKey] || [];
                                              return (
                                                <div key={col.id} className="hg-node-wrap">
                                                  <div className="hg-row tier-college">
                                                    <button
                                                      type="button"
                                                      className="hg-chevron-btn"
                                                      aria-expanded={colOpen}
                                                      aria-label={`Toggle ${col.name}`}
                                                      onClick={() => toggleNode(colKey, "college", col.id)}
                                                    >
                                                      <ChevronIcon open={colOpen} />
                                                    </button>
                                                    <span className="hg-row-icon">
                                                      <TierIcon tier="college" />
                                                    </span>
                                                    <button
                                                      type="button"
                                                      className="hg-row-title"
                                                      onClick={() => openDrawer("college", col)}
                                                    >
                                                      {col.name} ({col.code})
                                                    </button>
                                                    <span className="hg-pill">{col.code}</span>
                                                  </div>

                                                  {colOpen && (
                                                    <div className="hg-children">
                                                      {loadingKeys[colKey] ? (
                                                        <div className="hg-loading-row">Loading programmes...</div>
                                                      ) : progs.length === 0 ? (
                                                        <div className="hg-loading-row">No programmes</div>
                                                      ) : (
                                                        progs.map((prog) => {
                                                          const progKey = `prog:${prog.id}`;
                                                          const progOpen = isOpen(progKey);
                                                          const offs = childrenByKey[progKey] || [];
                                                          return (
                                                            <div key={prog.id} className="hg-node-wrap">
                                                              <div className="hg-row tier-prog">
                                                                <button
                                                                  type="button"
                                                                  className="hg-chevron-btn"
                                                                  aria-expanded={progOpen}
                                                                  aria-label={`Toggle ${prog.name}`}
                                                                  onClick={() => toggleNode(progKey, "prog", prog.id)}
                                                                >
                                                                  <ChevronIcon open={progOpen} />
                                                                </button>
                                                                <span className="hg-row-icon">
                                                                  <TierIcon tier="prog" />
                                                                </span>
                                                                <button
                                                                  type="button"
                                                                  className="hg-row-title"
                                                                  onClick={() => openDrawer("prog", prog)}
                                                                >
                                                                  {prog.name}
                                                                </button>
                                                                <span className="hg-pill">{prog.code}</span>
                                                              </div>

                                                              {progOpen && (
                                                                <div className="hg-children">
                                                                  {loadingKeys[progKey] ? (
                                                                    <div className="hg-loading-row">Loading courses...</div>
                                                                  ) : offs.length === 0 ? (
                                                                    <div className="hg-loading-row">No courses</div>
                                                                  ) : (
                                                                    offs.map((off) => {
                                                                      const offKey = `off:${off.id}`;
                                                                      const offOpen = isOpen(offKey);
                                                                      const allocs = childrenByKey[offKey] || [];
                                                                      return (
                                                                        <div key={off.id} className="hg-node-wrap">
                                                                          <div className="hg-row tier-subject">
                                                                            <button
                                                                              type="button"
                                                                              className="hg-chevron-btn"
                                                                              aria-expanded={offOpen}
                                                                              aria-label={`Toggle ${off.subjectName}`}
                                                                              onClick={() => toggleNode(offKey, "subject", off.id)}
                                                                            >
                                                                              <ChevronIcon open={offOpen} />
                                                                            </button>
                                                                            <span className="hg-row-icon hg-row-icon-boxed">
                                                                              <TierIcon tier="subject" />
                                                                            </span>
                                                                            <button
                                                                              type="button"
                                                                              className="hg-row-title"
                                                                              onClick={() => openDrawer("subject", off)}
                                                                            >
                                                                              {off.subjectCode} in {prog.code}
                                                                            </button>
                                                                            <span className="hg-pill hg-pill-neutral">
                                                                              Course
                                                                            </span>
                                                                            <div className="hg-row-actions">
                                                                              <button
                                                                                type="button"
                                                                                className="hg-icon-btn hg-inspect-btn"
                                                                                title="Inspect subject offering"
                                                                                aria-label={`Inspect ${off.subjectName}`}
                                                                                onClick={() => openDrawer("subject", off)}
                                                                              >
                                                                                <EyeIcon />
                                                                              </button>
                                                                              {canModifyTier("subject") && (
                                                                                <button
                                                                                  type="button"
                                                                                  role="switch"
                                                                                  aria-checked={Boolean(off.isActive)}
                                                                                  aria-label={`Toggle ${off.subjectCode} active`}
                                                                                  className="hg-switch"
                                                                                  onClick={() => toggleOfferingActive(off)}
                                                                                />
                                                                              )}
                                                                            </div>
                                                                          </div>

                                                                          {offOpen && (
                                                                            <div className="hg-children">
                                                                              {loadingKeys[offKey] ? (
                                                                                <div className="hg-loading-row">Loading faculty...</div>
                                                                              ) : allocs.length === 0 ? (
                                                                                <div className="hg-loading-row">No faculty allocated</div>
                                                                              ) : (
                                                                                allocs.map((al) => (
                                                                                  <div key={al.id} className="hg-node-wrap">
                                                                                    <div className="hg-row tier-teacher">
                                                                                      <span className="hg-row-icon">
                                                                                        <TierIcon tier="teacher" />
                                                                                      </span>
                                                                                      <button
                                                                                        type="button"
                                                                                        className="hg-row-title"
                                                                                        onClick={() => openDrawer("teacher", al)}
                                                                                      >
                                                                                        {al.teacherName}
                                                                                      </button>
                                                                                      <span className="hg-pill">{al.teacherSapId}</span>
                                                                                      <span className="hg-pill hg-pill-neutral">
                                                                                        Div {al.division} · {al.batch} · {al.type}
                                                                                      </span>
                                                                                    </div>
                                                                                  </div>
                                                                                ))
                                                                              )}
                                                                              {renderLoadMore("subject", off.id, offKey, allocs.length)}
                                                                            </div>
                                                                          )}
                                                                        </div>
                                                                      );
                                                                    })
                                                                  )}
                                                                  {renderLoadMore("prog", prog.id, progKey, offs.length)}
                                                                </div>
                                                              )}
                                                            </div>
                                                          );
                                                        })
                                                      )}
                                                      {renderLoadMore("college", col.id, colKey, progs.length)}
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })
                                          )}
                                          {renderLoadMore("inst", inst.id, instKey, cols.length)}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                              {renderLoadMore("org", org.id, orgKey, insts.length)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {renderLoadMore("root", "", "year:root", organizations.length)}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {selectedNode && (() => {
        const meta = getDrawerMeta(selectedNode);
        if (!meta) return null;
        return (
          <div className="hg-drawer-backdrop" onClick={() => setSelectedNode(null)}>
            <aside
              className="hg-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={`${meta.tierLabel} details`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="hg-drawer-head">
                <div className="hg-drawer-head-left">
                  <span className={`hg-drawer-icon tier-${meta.tierKey}`}>
                    <TierIcon tier={meta.tierKey} />
                  </span>
                  <div>
                    <span className="hg-drawer-kicker">{meta.tierLabel}</span>
                    <h2>{meta.title}</h2>
                    <div className="hg-drawer-sub">
                      {meta.code && <span className="hg-drawer-code">{meta.code}</span>}
                      <span className={`hg-status-pill ${meta.isActive ? "active" : "inactive"}`}>
                        {meta.isActive ? "isActive" : "inactive"}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="hg-drawer-close"
                  aria-label="Close details"
                  onClick={() => setSelectedNode(null)}
                >
                  ×
                </button>
              </div>

              <div className="hg-id-card">
                <div className="hg-id-row">
                  <span>{meta.semanticLabel}</span>
                  <code>{meta.semanticId}</code>
                  <button
                    type="button"
                    className="hg-copy-btn"
                    title="Copy ID"
                    onClick={() => copyText("sem", meta.semanticId)}
                  >
                    {copiedKey === "sem" ? "✓" : "⧉"}
                  </button>
                </div>
                <div className="hg-id-row">
                  <span>_id</span>
                  <code>{meta.mongoId}</code>
                  <button
                    type="button"
                    className="hg-copy-btn"
                    title="Copy _id"
                    onClick={() => copyText("mongo", meta.mongoId)}
                  >
                    {copiedKey === "mongo" ? "✓" : "⧉"}
                  </button>
                </div>
              </div>

              <div className="hg-drawer-actions">
                {canModifyTier(meta.tierKey) && (
                  <button
                    type="button"
                    className="hg-act-btn primary"
                    onClick={() => setIsEditing((v) => !v)}
                  >
                    ✎ Edit
                  </button>
                )}
                <button
                  type="button"
                  className="hg-act-btn"
                  onClick={() => onNavigate?.("/admin/graph")}
                >
                  ⑂ Lineage graph
                </button>
                {canModifyTier(meta.tierKey) && (
                  <button
                    type="button"
                    className="hg-act-btn danger"
                    disabled={saving}
                    onClick={softDeleteSelected}
                  >
                    🗑 Soft-delete
                  </button>
                )}
              </div>

              <div className="hg-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === "details"}
                  className={`hg-tab ${drawerTab === "details" ? "active" : ""}`}
                  onClick={() => setDrawerTab("details")}
                >
                  Details
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === "connections"}
                  className={`hg-tab ${drawerTab === "connections" ? "active" : ""}`}
                  onClick={() => setDrawerTab("connections")}
                >
                  Connections · {meta.connectionCount.toLocaleString()}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === "json"}
                  className={`hg-tab ${drawerTab === "json" ? "active" : ""}`}
                  onClick={() => setDrawerTab("json")}
                >
                  JSON
                </button>
              </div>

              <div className="hg-drawer-body">
                {isEditing && canModifyTier(meta.tierKey) ? (
                  <form className="hg-drawer-form" onSubmit={saveDrawerEdit}>
                    {(meta.tierKey === "org" ||
                      meta.tierKey === "inst" ||
                      meta.tierKey === "college" ||
                      meta.tierKey === "prog") && (
                      <>
                        <label>
                          Code
                          <input
                            value={editForm.code || ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, code: e.target.value }))}
                            required
                          />
                        </label>
                        <label>
                          Name
                          <input
                            value={editForm.name || ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                            required
                          />
                        </label>
                      </>
                    )}
                    {meta.tierKey === "subject" && (
                      <>
                        <label>
                          Academic Year
                          <input
                            value={editForm.academicYear || ""}
                            onChange={(e) =>
                              setEditForm((f) => ({ ...f, academicYear: e.target.value }))
                            }
                            required
                          />
                        </label>
                        <label>
                          Semester
                          <input
                            type="number"
                            value={editForm.semester ?? ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, semester: e.target.value }))}
                            required
                          />
                        </label>
                      </>
                    )}
                    {meta.tierKey === "teacher" && (
                      <>
                        <label>
                          Name
                          <input
                            value={editForm.name || ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                            required
                          />
                        </label>
                        <label>
                          Email
                          <input
                            value={editForm.email || ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                          />
                        </label>
                        <label>
                          Designation
                          <input
                            value={editForm.designation || ""}
                            onChange={(e) =>
                              setEditForm((f) => ({ ...f, designation: e.target.value }))
                            }
                          />
                        </label>
                        <label>
                          Phone
                          <input
                            value={editForm.phone || ""}
                            onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                          />
                        </label>
                      </>
                    )}
                    <div className="hg-form-btns">
                      <button
                        type="button"
                        className="hg-act-btn"
                        onClick={() => setIsEditing(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="hg-act-btn primary" disabled={saving}>
                        {saving ? "Saving..." : "Save changes"}
                      </button>
                    </div>
                  </form>
                ) : drawerTab === "details" ? (
                  <>
                    <div className="hg-drawer-section">
                      <span className="hg-section-label">Ancestry chain · root first</span>
                      <div className="hg-ancestry">
                        {meta.chain.map((anc, idx) => (
                          <button
                            key={`${anc.tierKey}:${idx}`}
                            type="button"
                            className={`hg-ancestry-row ${idx === meta.chain.length - 1 ? "current" : ""}`}
                            style={{ paddingLeft: `${idx * 16}px` }}
                            onClick={() => openDrawer(anc.tierKey, anc.item)}
                          >
                            {idx > 0 && <span className="hg-ancestry-arrow">↳</span>}
                            <span className={`hg-ancestry-icon tier-${anc.tierKey}`}>
                              <TierIcon tier={anc.tierKey} />
                            </span>
                            <strong>{anc.name}</strong>
                            <small>{anc.tierLabel}</small>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="hg-drawer-section">
                      <span className="hg-section-label">Fields</span>
                      <div className="hg-fields-list">
                        {meta.fields.map(([k, v]) => (
                          <div key={k} className="hg-field-row">
                            <span>{k}</span>
                            <strong>{String(v)}</strong>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="hg-drawer-section">
                      <span className="hg-section-label">Audit</span>
                      <div className="hg-audit-grid">
                        <div className="hg-audit-card">
                          <small>Created</small>
                          <strong>{formatAuditDate(meta.createdAt)}</strong>
                          <span>{formatRelativeTime(meta.createdAt)}</span>
                        </div>
                        <div className="hg-audit-card">
                          <small>Updated</small>
                          <strong>{formatAuditDate(meta.updatedAt)}</strong>
                          <span>{formatRelativeTime(meta.updatedAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="hg-drawer-section">
                      <span className="hg-section-label">remark</span>
                      <textarea
                        className="hg-remark-input"
                        rows={3}
                        placeholder="Add a note for other admins"
                        value={remark}
                        onChange={(e) => setRemark(e.target.value)}
                      />
                      <div className="hg-remark-footer">
                        <button
                          type="button"
                          className="hg-save-remark-btn"
                          onClick={saveRemark}
                        >
                          {remarkSaved ? "✓ Saved" : "Save remark"}
                        </button>
                      </div>
                    </div>
                  </>
                ) : drawerTab === "connections" ? (
                  <div className="hg-connections-list">
                    {meta.connections.length === 0 ? (
                      <p className="hg-empty">No direct child connections.</p>
                    ) : (
                      meta.connections.map((conn, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="hg-conn-item"
                          onClick={() => openDrawer(conn.tierKey, conn.item)}
                        >
                          <span className={`hg-ancestry-icon tier-${conn.tierKey}`}>
                            <TierIcon tier={conn.tierKey} />
                          </span>
                          <span>{conn.label}</span>
                        </button>
                      ))
                    )}
                  </div>
                ) : (
                  <pre className="hg-json-pre">{JSON.stringify(selectedNode.item, null, 2)}</pre>
                )}
              </div>
            </aside>
          </div>
        );
      })()}
      {canManageTimetable && showTimetableModal && (
        <TimetableUploadModal token={token} onClose={() => setShowTimetableModal(false)} />
      )}
    </div>
  );
}

export default AdminHierarchy;
