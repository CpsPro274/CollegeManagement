import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { canInPortal } from "../utils/rbac";
import "./AdminGraph.css";

const NODE_W = 244;
const NODE_H_DEFAULT = 78;
const COL_GAP = 120;
const COL_STEP = NODE_W + COL_GAP;

function allocMatchesOffering(alloc, off) {
  if (alloc.programmeId !== off.programmeId || alloc.subjectId !== off.subjectId) return false;
  if (
    alloc.academicYear !== undefined &&
    off.academicYear !== undefined &&
    alloc.academicYear !== off.academicYear
  ) {
    return false;
  }
  if (
    alloc.semester !== undefined &&
    off.semester !== undefined &&
    Number(alloc.semester) !== Number(off.semester)
  ) {
    return false;
  }
  return true;
}

function matchesAllocGroup(alloc, grp) {
  return (
    alloc.programmeId === grp.programmeId &&
    alloc.division === grp.division &&
    (alloc.batch === "ALL" || grp.batch === "ALL" || alloc.batch === grp.batch)
  );
}

async function adminFetchJson(url, options = {}, fallbackMsg = "Request failed") {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `${fallbackMsg} (${res.status})`);
  return data;
}

function buildLayout(view, viewportW, viewportH) {
  if (!view) {
    return { pos: {}, colX: {}, canvasWidth: viewportW, canvasHeight: viewportH };
  }

  const cols = [];
  if (view.organizations.length > 0) cols.push("org");
  if (view.institutions.length > 0) cols.push("inst");
  if (view.colleges.length > 0) cols.push("college");
  if (view.programmes.length > 0) cols.push("prog");
  if (view.offerings.length > 0) cols.push("off");
  if (view.teachers.length > 0) cols.push("teacher");
  if (view.groups.length > 0) cols.push("group");

  const totalWidth = cols.length > 0 ? cols.length * NODE_W + (cols.length - 1) * COL_GAP : NODE_W;
  const padX = 72;
  const canvasWidth = Math.max(viewportW + 400, totalWidth + padX + 400);
  const startX = padX;

  const colX = {};
  cols.forEach((c, idx) => {
    colX[c] = startX + idx * COL_STEP;
  });

  const TOP_Y = 48;
  const GAP = 20;
  const NODE_H = 78;
  const SLOT_H = NODE_H + GAP;
  const BRANCH_GAP = 16;
  const pos = {};

  const midpoint = (ys) =>
    ys.length > 0 ? ys.reduce((s, y) => s + y, 0) / ys.length : null;

  const orgs = [...view.organizations].sort((a, b) => a.code.localeCompare(b.code));
  const instsByOrg = new Map();
  [...view.institutions]
    .sort((a, b) => a.code.localeCompare(b.code))
    .forEach((i) => {
      if (!instsByOrg.has(i.organizationId)) instsByOrg.set(i.organizationId, []);
      instsByOrg.get(i.organizationId).push(i);
    });

  const colsByInst = new Map();
  [...view.colleges]
    .sort((a, b) => a.code.localeCompare(b.code))
    .forEach((c) => {
      if (!colsByInst.has(c.institutionId)) colsByInst.set(c.institutionId, []);
      colsByInst.get(c.institutionId).push(c);
    });

  const progsByCol = new Map();
  [...view.programmes]
    .sort((a, b) => a.code.localeCompare(b.code))
    .forEach((p) => {
      if (!progsByCol.has(p.collegeId)) progsByCol.set(p.collegeId, []);
      progsByCol.get(p.collegeId).push(p);
    });

  const offsByProg = new Map();
  [...view.offerings]
    .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode))
    .forEach((o) => {
      if (!offsByProg.has(o.programmeId)) offsByProg.set(o.programmeId, []);
      offsByProg.get(o.programmeId).push(o);
    });

  const teachers = [...view.teachers].sort((a, b) => a.sapId.localeCompare(b.sapId));
  const groups = [...view.groups].sort(
    (a, b) => a.division.localeCompare(b.division) || a.batch.localeCompare(b.batch)
  );

  // Bottom-up subtree height calculation (in px) so parents center cleanly over children
  const offHeight = (o) => {
    const tCount = teachers.filter((t) =>
      t.allocations.some((al) => allocMatchesOffering(al, o))
    ).length;
    return Math.max(1, tCount) * SLOT_H;
  };

  const progHeight = (p) => {
    const offs = offsByProg.get(p.id) || [];
    if (offs.length === 0) return SLOT_H;
    return offs.reduce((sum, o) => sum + offHeight(o), 0);
  };

  const colHeight = (c) => {
    const progs = progsByCol.get(c.id) || [];
    if (progs.length === 0) return SLOT_H;
    return progs.reduce((sum, p, idx) => sum + progHeight(p) + (idx > 0 ? BRANCH_GAP : 0), 0);
  };

  const instHeight = (i) => {
    const cs = colsByInst.get(i.id) || [];
    if (cs.length === 0) return SLOT_H;
    return cs.reduce((sum, c, idx) => sum + colHeight(c) + (idx > 0 ? BRANCH_GAP : 0), 0);
  };

  const orgHeight = (o) => {
    const is = instsByOrg.get(o.id) || [];
    if (is.length === 0) return SLOT_H;
    return is.reduce((sum, i, idx) => sum + instHeight(i) + (idx > 0 ? BRANCH_GAP : 0), 0);
  };

  const totalTreeH = orgs.reduce(
    (sum, o, idx) => sum + orgHeight(o) + (idx > 0 ? BRANCH_GAP : 0),
    0
  );
  const startY = totalTreeH > 0 && totalTreeH < viewportH - TOP_Y * 2
    ? Math.max(TOP_Y, Math.round((viewportH - totalTreeH) / 2))
    : TOP_Y;

  const placeSubtree = (items, getKey, getChildren, getHeight, colKey, yStart, gapBetween = 0) => {
    let cursor = yStart;
    const placedYs = [];
    items.forEach((item, idx) => {
      if (idx > 0) cursor += gapBetween;
      const h = getHeight(item);
      const children = getChildren(item);
      let y;
      if (children && children.length > 0) {
        const childYs = children.place(cursor);
        y = (childYs[0] + childYs[childYs.length - 1]) / 2;
      } else {
        y = cursor + (h - SLOT_H) / 2;
      }
      if (colX[colKey] !== undefined) {
        pos[getKey(item)] = { x: colX[colKey], y };
      }
      placedYs.push(y);
      cursor += h;
    });
    return placedYs;
  };

  const placeOffs = (progId, yStart) =>
    placeSubtree(
      offsByProg.get(progId) || [],
      (o) => `off:${o.id}`,
      () => null,
      offHeight,
      "off",
      yStart
    );

  const placeProgs = (colId, yStart) =>
    placeSubtree(
      progsByCol.get(colId) || [],
      (p) => `prog:${p.id}`,
      (p) => {
        const list = offsByProg.get(p.id) || [];
        return list.length > 0 ? { length: list.length, place: (y) => placeOffs(p.id, y) } : null;
      },
      progHeight,
      "prog",
      yStart,
      BRANCH_GAP
    );

  const placeCols = (instId, yStart) =>
    placeSubtree(
      colsByInst.get(instId) || [],
      (c) => `college:${c.id}`,
      (c) => {
        const list = progsByCol.get(c.id) || [];
        return list.length > 0 ? { length: list.length, place: (y) => placeProgs(c.id, y) } : null;
      },
      colHeight,
      "college",
      yStart,
      BRANCH_GAP
    );

  const placeInsts = (orgId, yStart) =>
    placeSubtree(
      instsByOrg.get(orgId) || [],
      (i) => `inst:${i.id}`,
      (i) => {
        const list = colsByInst.get(i.id) || [];
        return list.length > 0 ? { length: list.length, place: (y) => placeCols(i.id, y) } : null;
      },
      instHeight,
      "inst",
      yStart,
      BRANCH_GAP
    );

  if (colX.org !== undefined) {
    placeSubtree(
      orgs,
      (o) => `org:${o.id}`,
      (o) => {
        const list = instsByOrg.get(o.id) || [];
        return list.length > 0 ? { length: list.length, place: (y) => placeInsts(o.id, y) } : null;
      },
      orgHeight,
      "org",
      startY,
      BRANCH_GAP
    );
  }

  let maxH = Math.max(viewportH, startY + totalTreeH + 40);

  if (colX.teacher !== undefined) {
    const sortedTeachers = [...teachers].sort((a, b) => {
      const ya = midpoint(
        view.offerings
          .filter((o) => a.allocations.some((al) => allocMatchesOffering(al, o)))
          .map((o) => pos[`off:${o.id}`]?.y)
          .filter((y) => y !== undefined)
      );
      const yb = midpoint(
        view.offerings
          .filter((o) => b.allocations.some((al) => allocMatchesOffering(al, o)))
          .map((o) => pos[`off:${o.id}`]?.y)
          .filter((y) => y !== undefined)
      );
      return (ya ?? 0) - (yb ?? 0) || a.sapId.localeCompare(b.sapId);
    });
    let cursorY = startY;
    for (const t of sortedTeachers) {
      const ys = view.offerings
        .filter((o) => t.allocations.some((al) => allocMatchesOffering(al, o)))
        .map((o) => pos[`off:${o.id}`]?.y)
        .filter((y) => y !== undefined);
      const desired = midpoint(ys);
      const y = desired !== null ? Math.max(cursorY, desired) : cursorY;
      pos[`teacher:${t.id}`] = { x: colX.teacher, y };
      cursorY = y + SLOT_H;
    }
    maxH = Math.max(maxH, cursorY + 40);
  }

  if (colX.group !== undefined) {
    const sortedGroups = [...groups].sort((a, b) => {
      const ya = midpoint(
        teachers
          .filter((t) => t.allocations.some((al) => matchesAllocGroup(al, a)))
          .map((t) => pos[`teacher:${t.id}`]?.y)
          .filter((y) => y !== undefined)
      );
      const yb = midpoint(
        teachers
          .filter((t) => t.allocations.some((al) => matchesAllocGroup(al, b)))
          .map((t) => pos[`teacher:${t.id}`]?.y)
          .filter((y) => y !== undefined)
      );
      return (ya ?? 0) - (yb ?? 0) || a.division.localeCompare(b.division) || a.batch.localeCompare(b.batch);
    });
    let cursorY = startY;
    for (const g of sortedGroups) {
      const ys = teachers
        .filter((t) => t.allocations.some((al) => matchesAllocGroup(al, g)))
        .map((t) => pos[`teacher:${t.id}`]?.y)
        .filter((y) => y !== undefined);
      const desired = midpoint(ys);
      const y = desired !== null ? Math.max(cursorY, desired) : cursorY;
      pos[`group:${g.key}`] = { x: colX.group, y };
      cursorY = y + SLOT_H;
    }
    maxH = Math.max(maxH, cursorY + 40);
  }

  return { pos, colX, canvasWidth, canvasHeight: Math.max(viewportH + 400, maxH + 360) };
}

const GraphEdge = memo(function GraphEdge({ edgeKey, d, active, dim, setPathRef }) {
  return (
    <path
      ref={setPathRef(edgeKey)}
      d={d}
      className={`ag-edge ${active ? "active" : dim ? "dim" : ""}`}
    />
  );
});

function AdminGraph({ user, token, onNavigate }) {
  const canManageHierarchy = canInPortal(user, "hierarchy:manage", "admin");
  const canManageUsers = canInPortal(user, "users:manage", "admin");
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

  function canModifyNode(type) {
    if (!canManageHierarchy || type === "group") return false;
    if (type === "teacher" && !canManageUsers) return false;
    if (scopeType === "super_admin") return true;
    if (scopeType === "org_admin") return type !== "org";
    if (scopeType === "institute_admin") return type !== "org" && type !== "inst";
    if (scopeType === "college_admin") {
      return type !== "org" && type !== "inst" && type !== "college";
    }
    return false;
  }

  const [graph, setGraph] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");
  const [zoom, setZoom] = useState(1);
  const [expandedNodes, setExpandedNodes] = useState({});
  const [selection, setSelection] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [inlineEdit, setInlineEdit] = useState(null);
  const [saving, setSaving] = useState(false);
  const [dragOffsets, setDragOffsets] = useState({});
  const [isPanning, setIsPanning] = useState(false);

  const viewportRef = useRef(null);
  const containerRef = useRef(null);
  const nodeRefs = useRef(new Map());
  const pathRefs = useRef(new Map());
  const nodeHeightsRef = useRef(new Map());
  const dragRef = useRef(null);
  const panRef = useRef(null);

  const setNodeRef = (key) => (el) => {
    if (el) nodeRefs.current.set(key, el);
    else nodeRefs.current.delete(key);
  };

  const setPathRef = useCallback(
    (key) => (el) => {
      if (el) pathRefs.current.set(key, el);
      else pathRefs.current.delete(key);
    },
    []
  );

  const refreshGraph = useCallback((keepToast = false) => {
    setLoading(true);
    setError("");
    if (!keepToast) setToast("");
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await adminFetchJson(
          "/api/admin/graph",
          { headers: { Authorization: `Bearer ${token}` } },
          "Failed to load relationship graph"
        );
        if (!active) return;
        setGraph(data);
        setError("");
        setExpandedNodes((prev) => (Object.keys(prev).length > 0 ? prev : {}));
      } catch (err) {
        if (!active) return;
        setError(err.message || "Unable to load graph.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, reloadTick]);

  const view = useMemo(() => {
    if (!graph) return null;
    const q = search.trim().toLowerCase();

    const organizations = (graph.organizations || []).filter(
      (o) => !q || o.name.toLowerCase().includes(q) || o.code.toLowerCase().includes(q)
    );
    const activeOrgIds = new Set(organizations.map((o) => o.id));

    const institutions = (graph.institutions || []).filter(
      (i) =>
        (q && (i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q))) ||
        (activeOrgIds.has(i.organizationId) && expandedNodes[`org:${i.organizationId}`])
    );
    const activeInstIds = new Set(institutions.map((i) => i.id));

    const colleges = (graph.colleges || []).filter(
      (c) =>
        (q && (c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))) ||
        (activeInstIds.has(c.institutionId) && expandedNodes[`inst:${c.institutionId}`])
    );
    const activeCollegeIds = new Set(colleges.map((c) => c.id));

    const programmes = (graph.programmes || []).filter(
      (p) =>
        (q && (p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))) ||
        (activeCollegeIds.has(p.collegeId) && expandedNodes[`college:${p.collegeId}`])
    );
    const activeProgIds = new Set(programmes.map((p) => p.id));

    const offerings = (graph.offerings || []).filter(
      (o) =>
        (q &&
          (o.subjectName.toLowerCase().includes(q) ||
            o.subjectCode.toLowerCase().includes(q))) ||
        (activeProgIds.has(o.programmeId) && expandedNodes[`prog:${o.programmeId}`])
    );
    const activeOffIds = new Set(offerings.map((o) => o.id));

    const teacherMap = new Map();
    (graph.allocations || []).forEach((al) => {
      const hasExpandedOff = offerings.some(
        (o) => allocMatchesOffering(al, o) && activeOffIds.has(o.id) && expandedNodes[`off:${o.id}`]
      );
      const matchesSearch =
        q &&
        (al.teacherName.toLowerCase().includes(q) || al.teacherSapId.toLowerCase().includes(q));
      if (!hasExpandedOff && !matchesSearch) return;
      if (!teacherMap.has(al.teacherId)) {
        teacherMap.set(al.teacherId, {
          id: al.teacherId,
          name: al.teacherName,
          sapId: al.teacherSapId,
          email: al.teacherEmail,
          designation: al.teacherDesignation,
          phone: al.teacherPhone,
          programmeId: al.teacherProgrammeId,
          allocations: [],
        });
      }
      teacherMap.get(al.teacherId).allocations.push(al);
    });
    const teachers = Array.from(teacherMap.values());

    const expandedTeachers = teachers.filter((t) => expandedNodes[`teacher:${t.id}`]);
    const groups = (graph.groups || []).filter((g) =>
      expandedTeachers.some((t) =>
        t.allocations.some(
          (al) =>
            matchesAllocGroup(al, g) &&
            offerings.some((o) => allocMatchesOffering(al, o) && expandedNodes[`off:${o.id}`])
        )
      )
    );

    return {
      organizations,
      institutions,
      colleges,
      programmes,
      offerings,
      teachers,
      groups,
      allocations: graph.allocations || [],
    };
  }, [graph, search, expandedNodes]);

  const layout = useMemo(() => buildLayout(view, 1100, 620), [view]);

  const highlight = useMemo(() => {
    if (!view || !selection) return null;
    const orgIds = new Set();
    const instIds = new Set();
    const collegeIds = new Set();
    const progIds = new Set();
    const offIds = new Set();
    const teacherIds = new Set();
    const groupKeys = new Set();

    if (selection.type === "org") {
      orgIds.add(selection.id);
      view.institutions.filter((i) => i.organizationId === selection.id).forEach((i) => instIds.add(i.id));
    } else if (selection.type === "inst") {
      instIds.add(selection.id);
      const inst = view.institutions.find((i) => i.id === selection.id);
      if (inst) orgIds.add(inst.organizationId);
      view.colleges.filter((c) => c.institutionId === selection.id).forEach((c) => collegeIds.add(c.id));
    } else if (selection.type === "college") {
      collegeIds.add(selection.id);
      const col = view.colleges.find((c) => c.id === selection.id);
      if (col) {
        instIds.add(col.institutionId);
        const inst = view.institutions.find((i) => i.id === col.institutionId);
        if (inst) orgIds.add(inst.organizationId);
      }
      view.programmes.filter((p) => p.collegeId === selection.id).forEach((p) => progIds.add(p.id));
    } else if (selection.type === "prog") {
      progIds.add(selection.id);
      view.offerings.filter((o) => o.programmeId === selection.id).forEach((o) => offIds.add(o.id));
      view.groups.filter((g) => g.programmeId === selection.id).forEach((g) => groupKeys.add(g.key));
    } else if (selection.type === "off") {
      offIds.add(selection.id);
      const off = view.offerings.find((o) => o.id === selection.id);
      if (off) {
        progIds.add(off.programmeId);
        view.allocations
          .filter((a) => allocMatchesOffering(a, off))
          .forEach((a) => {
            teacherIds.add(a.teacherId);
            view.groups.filter((g) => matchesAllocGroup(a, g)).forEach((g) => groupKeys.add(g.key));
          });
      }
    } else if (selection.type === "teacher") {
      teacherIds.add(selection.id);
      view.allocations
        .filter((a) => a.teacherId === selection.id)
        .forEach((a) => {
          progIds.add(a.programmeId);
          view.offerings.filter((o) => allocMatchesOffering(a, o)).forEach((o) => offIds.add(o.id));
          view.groups.filter((g) => matchesAllocGroup(a, g)).forEach((g) => groupKeys.add(g.key));
        });
    } else if (selection.type === "group") {
      const grp = view.groups.find((g) => g.key === selection.id);
      if (grp) {
        groupKeys.add(grp.key);
        progIds.add(grp.programmeId);
        view.allocations
          .filter((a) => matchesAllocGroup(a, grp))
          .forEach((a) => {
            teacherIds.add(a.teacherId);
            view.offerings.filter((o) => allocMatchesOffering(a, o)).forEach((o) => offIds.add(o.id));
          });
      }
    }

    for (const pId of progIds) {
      const p = view.programmes.find((x) => x.id === pId);
      if (p?.collegeId) {
        collegeIds.add(p.collegeId);
        const col = view.colleges.find((c) => c.id === p.collegeId);
        if (col) {
          instIds.add(col.institutionId);
          const inst = view.institutions.find((i) => i.id === col.institutionId);
          if (inst) orgIds.add(inst.organizationId);
        }
      }
    }

    return { orgIds, instIds, collegeIds, progIds, offIds, teacherIds, groupKeys };
  }, [view, selection]);

  useLayoutEffect(() => {
    if (!view) {
      nodeHeightsRef.current.clear();
      return;
    }
    const heights = new Map();
    nodeRefs.current.forEach((el, key) => {
      if (el) heights.set(key, el.offsetHeight || NODE_H_DEFAULT);
    });
    nodeHeightsRef.current = heights;
  }, [view, layout]);

  const getNodePos = useCallback(
    (key) => {
      const base = layout.pos[key];
      if (!base) return null;
      const off = dragOffsets[key];
      return off ? { x: base.x + off.dx, y: base.y + off.dy } : base;
    },
    [layout.pos, dragOffsets]
  );

  const edgePairs = useMemo(() => {
    if (!view) return [];
    const pairs = [];
    const seen = new Set();
    const pushPair = (fromKey, toKey) => {
      const k = `${fromKey}->${toKey}`;
      if (seen.has(k)) return;
      seen.add(k);
      pairs.push({ key: k, fromKey, toKey });
    };

    for (const i of view.institutions) {
      pushPair(`org:${i.organizationId}`, `inst:${i.id}`);
    }
    for (const c of view.colleges) {
      pushPair(`inst:${c.institutionId}`, `college:${c.id}`);
    }
    for (const p of view.programmes) {
      if (!p.collegeId) continue;
      pushPair(`college:${p.collegeId}`, `prog:${p.id}`);
    }
    const hasSearch = Boolean(search.trim());
    for (const o of view.offerings) {
      pushPair(`prog:${o.programmeId}`, `off:${o.id}`);
      if (!expandedNodes[`off:${o.id}`] && !hasSearch) continue;
      for (const t of view.teachers) {
        if (t.allocations.some((al) => allocMatchesOffering(al, o))) {
          pushPair(`off:${o.id}`, `teacher:${t.id}`);
        }
      }
    }
    for (const t of view.teachers) {
      if (!expandedNodes[`teacher:${t.id}`] && !hasSearch) continue;
      for (const g of view.groups) {
        if (t.allocations.some((al) => matchesAllocGroup(al, g))) {
          pushPair(`teacher:${t.id}`, `group:${g.key}`);
        }
      }
    }
    return pairs;
  }, [view, expandedNodes, search]);

  const paths = useMemo(() => {
    if (!edgePairs.length) return [];
    const edgeList = [];

    for (const { key, fromKey, toKey } of edgePairs) {
      const p1 = getNodePos(fromKey);
      const p2 = getNodePos(toKey);
      if (!p1 || !p2) continue;

      const h1 = nodeHeightsRef.current.get(fromKey) ?? NODE_H_DEFAULT;
      const h2 = nodeHeightsRef.current.get(toKey) ?? NODE_H_DEFAULT;
      const x1 = p1.x + NODE_W;
      const y1 = p1.y + h1 / 2;
      const x2 = p2.x;
      const y2 = p2.y + h2 / 2;
      const cx = (x1 + x2) / 2;

      let active = false;
      if (highlight) {
        const [ft, fid] = fromKey.split(":");
        const [tt, tid] = toKey.split(":");
        const has = (t, id) => {
          if (t === "org") return highlight.orgIds.has(id);
          if (t === "inst") return highlight.instIds.has(id);
          if (t === "college") return highlight.collegeIds.has(id);
          if (t === "prog") return highlight.progIds.has(id);
          if (t === "off") return highlight.offIds.has(id);
          if (t === "teacher") return highlight.teacherIds.has(id);
          if (t === "group") return highlight.groupKeys.has(id);
          return false;
        };
        active = has(ft, fid) && has(tt, tid);
      }

      edgeList.push({
        key,
        d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        active,
      });
    }

    return edgeList;
  }, [edgePairs, getNodePos, highlight]);

  function handleNodePointerDown(e, nodeKey) {
    if (e.button !== 0) return;
    if (e.target.closest("button")) return;
    e.stopPropagation();
    const curOff = dragOffsets[nodeKey] || { dx: 0, dy: 0 };
    const base = layout.pos[nodeKey];
    if (!base) return;
    dragRef.current = {
      key: nodeKey,
      startX: e.clientX,
      startY: e.clientY,
      baseX: base.x,
      baseY: base.y,
      origDx: curOff.dx,
      origDy: curOff.dy,
      curDx: curOff.dx,
      curDy: curOff.dy,
      moved: false,
      connected: edgePairs.filter((ep) => ep.fromKey === nodeKey || ep.toKey === nodeKey),
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handleNodePointerMove(e) {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / zoom;
    const dy = (e.clientY - d.startY) / zoom;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) {
      d.moved = true;
    }
    if (!d.moved) return;
    d.curDx = d.origDx + dx;
    d.curDy = d.origDy + dy;

    const nodeEl = nodeRefs.current.get(d.key);
    if (nodeEl) {
      nodeEl.style.left = `${d.baseX + d.curDx}px`;
      nodeEl.style.top = `${d.baseY + d.curDy}px`;
    }

    for (const ep of d.connected) {
      const pathEl = pathRefs.current.get(ep.key);
      if (!pathEl) continue;
      const p1 = ep.fromKey === d.key ? { x: d.baseX + d.curDx, y: d.baseY + d.curDy } : getNodePos(ep.fromKey);
      const p2 = ep.toKey === d.key ? { x: d.baseX + d.curDx, y: d.baseY + d.curDy } : getNodePos(ep.toKey);
      if (!p1 || !p2) continue;
      const h1 = nodeHeightsRef.current.get(ep.fromKey) ?? NODE_H_DEFAULT;
      const h2 = nodeHeightsRef.current.get(ep.toKey) ?? NODE_H_DEFAULT;
      const x1 = p1.x + NODE_W;
      const y1 = p1.y + h1 / 2;
      const x2 = p2.x;
      const y2 = p2.y + h2 / 2;
      const cx = (x1 + x2) / 2;
      pathEl.setAttribute("d", `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`);
    }
  }

  function handleNodePointerUp(e) {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (d.moved) {
      setDragOffsets((prev) => ({
        ...prev,
        [d.key]: { dx: d.curDx, dy: d.curDy },
      }));
    } else if (
      d.key.startsWith("org:") ||
      d.key.startsWith("inst:") ||
      d.key.startsWith("college:") ||
      d.key.startsWith("prog:") ||
      d.key.startsWith("off:") ||
      d.key.startsWith("teacher:")
    ) {
      toggleExpand(d.key);
    }
  }

  function handleViewportPointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest(".ag-node")) return;
    const vp = viewportRef.current;
    if (!vp) return;
    panRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
      moved: false,
    };
    setIsPanning(true);
  }

  function handleViewportPointerMove(e) {
    const p = panRef.current;
    const vp = viewportRef.current;
    if (!p || !vp) return;
    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;
    if (!p.moved && Math.hypot(dx, dy) > 3) p.moved = true;
    vp.scrollLeft = p.scrollLeft - dx;
    vp.scrollTop = p.scrollTop - dy;
  }

  function handleViewportPointerUp() {
    const p = panRef.current;
    panRef.current = null;
    setIsPanning(false);
    if (p && !p.moved) {
      setSelection(null);
    }
  }

  function handleViewportWheel(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((prev) => {
      const next = Math.min(2, Math.max(0.4, +(prev * factor).toFixed(2)));
      if (next === prev) return prev;
      const ratio = next / prev;
      requestAnimationFrame(() => {
        vp.scrollLeft = (vp.scrollLeft + mouseX) * ratio - mouseX;
        vp.scrollTop = (vp.scrollTop + mouseY) * ratio - mouseY;
      });
      return next;
    });
  }

  function toggleExpand(key) {
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function expandAll() {
    if (!graph) return;
    const next = {};
    graph.organizations.forEach((o) => {
      next[`org:${o.id}`] = true;
    });
    graph.institutions.forEach((i) => {
      next[`inst:${i.id}`] = true;
    });
    graph.colleges.forEach((c) => {
      next[`college:${c.id}`] = true;
    });
    graph.programmes.forEach((p) => {
      next[`prog:${p.id}`] = true;
    });
    (graph.offerings || []).forEach((o) => {
      next[`off:${o.id}`] = true;
    });
    (graph.allocations || []).forEach((al) => {
      next[`teacher:${al.teacherId}`] = true;
    });
    setExpandedNodes(next);
  }

  function collapseAll() {
    setExpandedNodes({});
  }

  function selectNode(type, item) {
    setSelection({ type, id: type === "group" ? item.key : item.id, item });
    setIsEditing(false);
    setInlineEdit(null);
    if (type === "org" || type === "inst" || type === "college" || type === "prog") {
      setEditForm({ code: item.code || "", name: item.name || "" });
    } else if (type === "off") {
      setEditForm({
        academicYear: item.academicYear || "",
        semester: item.semester ?? "",
      });
    } else if (type === "teacher") {
      setEditForm({
        name: item.name || "",
        email: item.email || "",
        designation: item.designation || "",
        phone: item.phone || "",
      });
    } else {
      setEditForm(null);
    }
  }

  function getParentChain(sel) {
    if (!sel || !graph) return [];
    const { type, item } = sel;
    const orgs = graph.organizations || [];
    const insts = graph.institutions || [];
    const cols = graph.colleges || [];
    const progs = graph.programmes || [];

    const findProg = (progId) => progs.find((p) => p.id === progId);
    const findCol = (colId) => cols.find((c) => c.id === colId);
    const findInst = (instId) => insts.find((i) => i.id === instId);
    const findOrg = (orgId) => orgs.find((o) => o.id === orgId);

    const chain = [];
    const pushNode = (nodeType, node, kicker) => {
      if (!node) return;
      chain.unshift({
        type: nodeType,
        id: node.id,
        label: node.name || node.code,
        kicker,
        item: node,
      });
    };

    if (type === "inst") {
      pushNode("org", findOrg(item.organizationId), "Organization");
    } else if (type === "college") {
      const inst = findInst(item.institutionId);
      pushNode("inst", inst, "Institute");
      if (inst) pushNode("org", findOrg(inst.organizationId), "Organization");
    } else if (type === "prog") {
      const col = findCol(item.collegeId);
      pushNode("college", col, "School");
      const inst = col ? findInst(col.institutionId) : null;
      pushNode("inst", inst, "Institute");
      if (inst) pushNode("org", findOrg(inst.organizationId), "Organization");
    } else if (type === "off" || type === "group" || type === "teacher") {
      const progId =
        item.programmeId ||
        item.allocations?.[0]?.programmeId ||
        (graph.offerings || []).find((o) => o.id === item.allocations?.[0]?.offeringId)?.programmeId;
      const prog = findProg(progId);
      pushNode("prog", prog, "Programme");
      const col = prog ? findCol(prog.collegeId) : null;
      pushNode("college", col, "School");
      const inst = col ? findInst(col.institutionId) : null;
      pushNode("inst", inst, "Institute");
      if (inst) pushNode("org", findOrg(inst.organizationId), "Organization");
    }
    return chain;
  }

  function getNodeDetailRows(sel) {
    if (!sel) return [];
    const { type, item } = sel;
    if (type === "org" || type === "inst" || type === "college" || type === "prog") {
      const codeFieldMap = {
        org: "organizationCode",
        inst: "institutionCode",
        college: "collegeCode",
        prog: "programmeCode",
      };
      const rows = [
        { label: "ID", value: item.id },
        { label: "Code", value: item.code, apiKey: codeFieldMap[type], itemKey: "code", upper: true },
        { label: "Name", value: item.name, apiKey: "name", itemKey: "name" },
      ];
      if (item.level) rows.push({ label: "Level", value: item.level });
      if (item.mode) rows.push({ label: "Mode", value: item.mode });
      if (item.credits !== undefined) rows.push({ label: "Credits", value: item.credits });
      if (item.status) rows.push({ label: "Status", value: item.status });
      return rows;
    }
    if (type === "off") {
      return [
        { label: "ID", value: item.id },
        { label: "Subject Code", value: item.subjectCode },
        { label: "Subject Name", value: item.subjectName },
        { label: "Semester", value: item.semester, apiKey: "semester", itemKey: "semester", type: "number" },
        { label: "Academic Year", value: item.academicYear, apiKey: "academicYear", itemKey: "academicYear" },
      ].filter((r) => r.value !== undefined && r.value !== null && r.value !== "");
    }
    if (type === "teacher") {
      return [
        { label: "ID", value: item.id },
        { label: "SAP ID", value: item.sapId },
        { label: "Name", value: item.name, apiKey: "name", itemKey: "name" },
        { label: "Email", value: item.email, apiKey: "email", itemKey: "email" },
        { label: "Designation", value: item.designation, apiKey: "designation", itemKey: "designation" },
        { label: "Phone", value: item.phone, apiKey: "phone", itemKey: "phone" },
        { label: "Allocations", value: item.allocations?.length ?? 0 },
      ].filter((r) => r.value !== undefined && r.value !== null && r.value !== "");
    }
    if (type === "group") {
      return [
        { label: "Division", value: item.division },
        { label: "Batch", value: item.batch },
        { label: "Academic Year", value: item.academicYear },
        { label: "Semester", value: item.semester },
        { label: "Students", value: Array.isArray(item.students) ? item.students.length : 0 },
      ].filter((r) => r.value !== undefined && r.value !== null && r.value !== "");
    }
    return [];
  }

  function getPatchEndpoint(type, id) {
    const map = {
      org: `/api/admin/organizations/${id}`,
      inst: `/api/admin/institutions/${id}`,
      college: `/api/admin/colleges/${id}`,
      prog: `/api/admin/programmes/${id}`,
      off: `/api/admin/offerings/${id}`,
      teacher: `/api/admin/users/${id}`,
    };
    return map[type] || null;
  }

  async function saveInlineField(e) {
    e.preventDefault();
    if (!selection || !inlineEdit || !canModifyNode(selection.type)) return;
    const url = getPatchEndpoint(selection.type, selection.id);
    if (!url) return;

    const raw = String(inlineEdit.value ?? "").trim();
    const val = inlineEdit.upper
      ? raw.toUpperCase()
      : inlineEdit.type === "number"
        ? Number(raw)
        : raw;

    setSaving(true);
    setError("");
    setToast("");
    try {
      await adminFetchJson(
        url,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ [inlineEdit.apiKey]: val }),
        },
        "Failed to update field"
      );
      setSelection((prev) =>
        prev ? { ...prev, item: { ...prev.item, [inlineEdit.itemKey]: val } } : prev
      );
      setInlineEdit(null);
      setToast("Saved & synced!");
      refreshGraph(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveSelectedNode(e) {
    e.preventDefault();
    if (!selection || !editForm || !canModifyNode(selection.type)) return;
    const url = getPatchEndpoint(selection.type, selection.id);
    if (!url) return;

    let body = {};
    if (selection.type === "org" || selection.type === "inst" || selection.type === "college" || selection.type === "prog") {
      const codeFieldMap = {
        org: "organizationCode",
        inst: "institutionCode",
        college: "collegeCode",
        prog: "programmeCode",
      };
      body = {
        [codeFieldMap[selection.type]]: editForm.code.trim().toUpperCase(),
        name: editForm.name.trim(),
      };
    } else if (selection.type === "off") {
      body = {
        academicYear: editForm.academicYear.trim(),
        semester: Number(editForm.semester),
      };
    } else if (selection.type === "teacher") {
      body = {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        designation: editForm.designation.trim(),
        phone: editForm.phone.trim(),
      };
    }

    setSaving(true);
    setError("");
    setToast("");
    try {
      await adminFetchJson(
        url,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        },
        "Failed to update node"
      );
      setSelection((prev) =>
        prev
          ? {
              ...prev,
              item: {
                ...prev.item,
                ...(editForm.code !== undefined ? { code: editForm.code.trim().toUpperCase() } : {}),
                ...(editForm.name !== undefined ? { name: editForm.name.trim() } : {}),
                ...(editForm.academicYear !== undefined ? { academicYear: editForm.academicYear.trim() } : {}),
                ...(editForm.semester !== undefined ? { semester: Number(editForm.semester) } : {}),
                ...(editForm.email !== undefined ? { email: editForm.email.trim() } : {}),
                ...(editForm.designation !== undefined ? { designation: editForm.designation.trim() } : {}),
                ...(editForm.phone !== undefined ? { phone: editForm.phone.trim() } : {}),
              },
            }
          : prev
      );
      setToast("Saved & synced!");
      setIsEditing(false);
      refreshGraph(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ag-page">
      <header className="ag-toolbar">
        <div className="ag-toolbar-left">
          <h1>Relationship Graph</h1>
          <input
            type="search"
            className="ag-search"
            aria-label="Search graph nodes"
            placeholder="Search organizations, colleges, programmes, faculty..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="ag-toolbar-right">
          <button type="button" className="ag-btn" onClick={() => onNavigate?.("/admin/hierarchy")}>
            Hierarchy Tree
          </button>
          <button type="button" className="ag-btn" onClick={expandAll}>
            Expand All
          </button>
          <button type="button" className="ag-btn" onClick={collapseAll}>
            Collapse All
          </button>
          {Object.keys(dragOffsets).length > 0 && (
            <button type="button" className="ag-btn" onClick={() => setDragOffsets({})}>
              Reset Layout
            </button>
          )}
          <div className="ag-zoom-group">
            <button
              type="button"
              className="ag-btn"
              onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)))}
            >
              −
            </button>
            <span>{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="ag-btn"
              onClick={() => setZoom((z) => Math.min(2, +(z + 0.1).toFixed(2)))}
            >
              +
            </button>
            <button type="button" className="ag-btn" onClick={() => setZoom(1)}>
              Reset
            </button>
          </div>
          <button type="button" className="ag-btn primary" onClick={() => refreshGraph(false)} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
      </header>

      {error && (
        <div className="ag-alert error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => refreshGraph(false)}>
            Retry
          </button>
        </div>
      )}
      {toast && (
        <div className="ag-alert success" role="status">
          <span>{toast}</span>
        </div>
      )}

      <div className="ag-workspace">
        <div
          className={`ag-viewport ${isPanning ? "panning" : ""}`}
          ref={viewportRef}
          onWheel={handleViewportWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
        >
          {loading && !graph ? (
            <p className="ag-empty">Loading relationship graph...</p>
          ) : !view ? (
            <p className="ag-empty">No graph data available.</p>
          ) : (
            <div
              className="ag-zoom-spacer"
              style={{
                width: `${Math.ceil(layout.canvasWidth * zoom)}px`,
                height: `${Math.ceil(layout.canvasHeight * zoom)}px`,
              }}
            >
            <div
              ref={containerRef}
              className="ag-canvas"
              style={{
                width: `${layout.canvasWidth}px`,
                height: `${layout.canvasHeight}px`,
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
              }}
            >

              <svg className="ag-svg" aria-hidden="true">
                {paths.map((p) => (
                  <GraphEdge
                    key={p.key}
                    edgeKey={p.key}
                    d={p.d}
                    active={p.active}
                    dim={Boolean(highlight)}
                    setPathRef={setPathRef}
                  />
                ))}
              </svg>

              {view.organizations.map((o) => {
                const pos = getNodePos(`org:${o.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.orgIds.has(o.id);
                const isExp = Boolean(expandedNodes[`org:${o.id}`]);
                return (
                  <div
                    key={o.id}
                    ref={setNodeRef(`org:${o.id}`)}
                    className={`ag-node ag-org ${selection?.type === "org" && selection.id === o.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `org:${o.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">ORG • {o.code}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${o.name} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("org", o);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${o.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`org:${o.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{o.name}</strong>
                  </div>
                );
              })}

              {view.institutions.map((i) => {
                const pos = getNodePos(`inst:${i.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.instIds.has(i.id);
                const isExp = Boolean(expandedNodes[`inst:${i.id}`]);
                return (
                  <div
                    key={i.id}
                    ref={setNodeRef(`inst:${i.id}`)}
                    className={`ag-node ag-inst ${selection?.type === "inst" && selection.id === i.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `inst:${i.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">INST • {i.code}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${i.name} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("inst", i);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${i.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`inst:${i.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{i.name}</strong>
                  </div>
                );
              })}

              {view.colleges.map((c) => {
                const pos = getNodePos(`college:${c.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.collegeIds.has(c.id);
                const isExp = Boolean(expandedNodes[`college:${c.id}`]);
                return (
                  <div
                    key={c.id}
                    ref={setNodeRef(`college:${c.id}`)}
                    className={`ag-node ag-college ${selection?.type === "college" && selection.id === c.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `college:${c.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">COLLEGE • {c.code}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${c.name} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("college", c);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${c.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`college:${c.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{c.name}</strong>
                  </div>
                );
              })}

              {view.programmes.map((p) => {
                const pos = getNodePos(`prog:${p.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.progIds.has(p.id);
                const isExp = Boolean(expandedNodes[`prog:${p.id}`]);
                return (
                  <div
                    key={p.id}
                    ref={setNodeRef(`prog:${p.id}`)}
                    className={`ag-node ag-prog ${selection?.type === "prog" && selection.id === p.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `prog:${p.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">PROG • {p.code}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${p.name} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("prog", p);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${p.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`prog:${p.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{p.name}</strong>
                  </div>
                );
              })}

              {view.offerings.map((o) => {
                const pos = getNodePos(`off:${o.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.offIds.has(o.id);
                const isExp = Boolean(expandedNodes[`off:${o.id}`]);
                return (
                  <div
                    key={o.id}
                    ref={setNodeRef(`off:${o.id}`)}
                    className={`ag-node ag-off ${selection?.type === "off" && selection.id === o.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `off:${o.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">{o.subjectCode} · SEM {o.semester}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${o.subjectName} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("off", o);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${o.subjectName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`off:${o.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{o.subjectName}</strong>
                  </div>
                );
              })}

              {view.teachers.map((t) => {
                const pos = getNodePos(`teacher:${t.id}`);
                if (!pos) return null;
                const lit = !highlight || highlight.teacherIds.has(t.id);
                const isExp = Boolean(expandedNodes[`teacher:${t.id}`]);
                return (
                  <div
                    key={t.id}
                    ref={setNodeRef(`teacher:${t.id}`)}
                    className={`ag-node ag-teacher ${selection?.type === "teacher" && selection.id === t.id ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `teacher:${t.id}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">FACULTY • {t.sapId}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open ${t.name} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("teacher", t);
                          }}
                        >
                          ↗
                        </button>
                        <button
                          type="button"
                          className="ag-exp-btn"
                          aria-label={`Toggle ${t.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(`teacher:${t.id}`);
                          }}
                        >
                          {isExp ? "−" : "+"}
                        </button>
                      </div>
                    </div>
                    <strong>{t.name}</strong>
                  </div>
                );
              })}

              {view.groups.map((g) => {
                const pos = getNodePos(`group:${g.key}`);
                if (!pos) return null;
                const lit = !highlight || highlight.groupKeys.has(g.key);
                return (
                  <div
                    key={g.key}
                    ref={setNodeRef(`group:${g.key}`)}
                    className={`ag-node ag-group ${selection?.type === "group" && selection.id === g.key ? "selected" : ""} ${!lit ? "dim" : ""}`}
                    style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${NODE_W}px` }}
                    onPointerDown={(e) => handleNodePointerDown(e, `group:${g.key}`)}
                    onPointerMove={handleNodePointerMove}
                    onPointerUp={handleNodePointerUp}
                  >
                    <div className="ag-node-head">
                      <span className="ag-node-badge">DIV {g.division} • {g.batch}</span>
                      <div className="ag-node-actions">
                        <button
                          type="button"
                          className="ag-open-btn"
                          title="Open details"
                          aria-label={`Open Div ${g.division} details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectNode("group", g);
                          }}
                        >
                          ↗
                        </button>
                      </div>
                    </div>
                    <strong>{g.students.length} Student(s)</strong>
                  </div>
                );
              })}
            </div>
            </div>
          )}
        </div>

        {selection && (() => {
          const canEditSelected = canModifyNode(selection.type);
          return (
          <aside className="ag-drawer" aria-label="Node details">
            <div className="ag-drawer-head">
              <div>
                <span className="ag-node-badge">{selection.type.toUpperCase()}</span>
                <h2>{selection.item.name || selection.item.subjectName || `Div ${selection.item.division}`}</h2>
              </div>
              <button type="button" className="ag-btn" onClick={() => setSelection(null)}>
                ×
              </button>
            </div>

            {getParentChain(selection).length > 0 && (
              <div className="ag-drawer-lineage" aria-label="Parent lineage">
                {getParentChain(selection).map((anc, idx) => (
                  <Fragment key={`${anc.type}:${anc.id}`}>
                    {idx > 0 && <span className="ag-lineage-sep" aria-hidden="true">→</span>}
                    <button
                      type="button"
                      className="ag-lineage-pill"
                      title={`${anc.kicker}: ${anc.label}`}
                      onClick={() => selectNode(anc.type, anc.item)}
                    >
                      <small>{anc.kicker}</small>
                      <span>{anc.label}</span>
                    </button>
                  </Fragment>
                ))}
              </div>
            )}

            {isEditing && editForm && canEditSelected ? (
              <form className="ag-drawer-form" onSubmit={saveSelectedNode}>
                {selection.type === "off" ? (
                  <>
                    <label>
                      Academic Year
                      <input
                        value={editForm.academicYear}
                        onChange={(e) => setEditForm((f) => ({ ...f, academicYear: e.target.value }))}
                        required
                      />
                    </label>
                    <label>
                      Semester
                      <input
                        type="number"
                        value={editForm.semester}
                        onChange={(e) => setEditForm((f) => ({ ...f, semester: e.target.value }))}
                        required
                      />
                    </label>
                  </>
                ) : selection.type === "teacher" ? (
                  <>
                    <label>
                      Name
                      <input
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                        required
                      />
                    </label>
                    <label>
                      Email
                      <input
                        value={editForm.email}
                        onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                      />
                    </label>
                    <label>
                      Designation
                      <input
                        value={editForm.designation}
                        onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))}
                      />
                    </label>
                    <label>
                      Phone
                      <input
                        value={editForm.phone}
                        onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      Code
                      <input
                        value={editForm.code}
                        onChange={(e) => setEditForm((f) => ({ ...f, code: e.target.value }))}
                        required
                      />
                    </label>
                    <label>
                      Name
                      <input
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                        required
                      />
                    </label>
                  </>
                )}
                <div className="ag-drawer-actions">
                  <button
                    type="button"
                    className="ag-btn"
                    onClick={() => {
                      setIsEditing(false);
                      selectNode(selection.type, selection.item);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="ag-btn primary" disabled={saving}>
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <table className="ag-drawer-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {getNodeDetailRows(selection).map((row) => {
                      const isRowEditing = canEditSelected && inlineEdit?.label === row.label;
                      return (
                        <tr key={row.label}>
                          <td>{row.label}</td>
                          <td>
                            {isRowEditing ? (
                              <form className="ag-inline-edit" onSubmit={saveInlineField}>
                                <input
                                  type={row.type || "text"}
                                  value={inlineEdit.value}
                                  onChange={(e) =>
                                    setInlineEdit((prev) => ({ ...prev, value: e.target.value }))
                                  }
                                  autoFocus
                                  required
                                />
                                <div className="ag-inline-btns">
                                  <button type="submit" className="ag-inline-save" disabled={saving}>
                                    {saving ? "..." : "Save"}
                                  </button>
                                  <button
                                    type="button"
                                    className="ag-inline-cancel"
                                    onClick={() => setInlineEdit(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="ag-cell-val">
                                <span>{String(row.value)}</span>
                                {row.apiKey && canEditSelected && (
                                  <button
                                    type="button"
                                    className="ag-cell-edit-btn"
                                    title={`Edit ${row.label}`}
                                    aria-label={`Edit ${row.label}`}
                                    onClick={() =>
                                      setInlineEdit({
                                        label: row.label,
                                        apiKey: row.apiKey,
                                        itemKey: row.itemKey,
                                        upper: Boolean(row.upper),
                                        type: row.type || "text",
                                        value: String(row.value ?? ""),
                                      })
                                    }
                                  >
                                    ✎
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {editForm && canEditSelected && (
                  <div className="ag-drawer-actions">
                    <button
                      type="button"
                      className="ag-btn primary"
                      onClick={() => {
                        setInlineEdit(null);
                        setIsEditing(true);
                      }}
                    >
                      Edit All
                    </button>
                  </div>
                )}
              </>
            )}
          </aside>
          );
        })()}
      </div>
    </div>
  );
}

export default AdminGraph;
