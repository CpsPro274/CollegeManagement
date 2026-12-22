import { useCallback, useEffect, useMemo, useState } from "react";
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

function AdminHierarchy({ token, onNavigate }) {
  const [graph, setGraph] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [orgFilter, setOrgFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [expanded, setExpanded] = useState({});
  const [selectedNode, setSelectedNode] = useState(null);

  const loadGraph = useCallback(() => {
    setLoading(true);
    setError("");
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/graph", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to load hierarchy (${res.status})`);
        if (!active) return;
        setGraph(data);
        setError("");

        const initialExpanded = { "year:root": true };
        (data.organizations || []).forEach((o) => {
          initialExpanded[`org:${o.id}`] = true;
        });
        (data.institutions || []).forEach((i) => {
          initialExpanded[`inst:${i.id}`] = true;
        });
        (data.colleges || []).forEach((c) => {
          initialExpanded[`college:${c.id}`] = true;
        });
        (data.programmes || []).slice(0, 4).forEach((p) => {
          initialExpanded[`prog:${p.id}`] = true;
        });
        setExpanded(initialExpanded);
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

  const academicYears = useMemo(() => {
    if (!graph) return [];
    const set = new Set();
    (graph.offerings || []).forEach((o) => {
      if (o.academicYear) set.add(o.academicYear);
    });
    return Array.from(set).sort().reverse();
  }, [graph]);

  const treeData = useMemo(() => {
    if (!graph) return null;
    const q = search.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matchesAll = (parts) => {
      if (terms.length === 0) return true;
      const hay = parts.filter(Boolean).join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    };

    const orgById = new Map((graph.organizations || []).map((o) => [o.id, o]));
    const instById = new Map((graph.institutions || []).map((i) => [i.id, i]));
    const colById = new Map((graph.colleges || []).map((c) => [c.id, c]));

    const offeringsByProg = new Map();
    (graph.offerings || []).forEach((off) => {
      if (yearFilter && off.academicYear !== yearFilter) return;
      if (!offeringsByProg.has(off.programmeId)) offeringsByProg.set(off.programmeId, []);
      offeringsByProg.get(off.programmeId).push(off);
    });

    const allocsByKey = new Map();
    (graph.allocations || []).forEach((al) => {
      const k = `${al.programmeId}:${al.subjectId}:${al.academicYear}:${al.semester}`;
      if (!allocsByKey.has(k)) allocsByKey.set(k, []);
      allocsByKey.get(k).push(al);
    });

    const groupsByProg = new Map();
    (graph.groups || []).forEach((g) => {
      if (!groupsByProg.has(g.programmeId)) groupsByProg.set(g.programmeId, []);
      groupsByProg.get(g.programmeId).push(g);
    });

    const progsByCollege = new Map();
    (graph.programmes || []).forEach((p) => {
      const col = colById.get(p.collegeId);
      const inst = col ? instById.get(col.institutionId) : null;
      const org = inst ? orgById.get(inst.organizationId) : null;
      const progCtx = [org?.code, org?.name, inst?.code, inst?.name, col?.code, col?.name, p.code, p.name];

      const offs = (offeringsByProg.get(p.id) || []).map((o) => {
        const allocs = allocsByKey.get(`${o.programmeId}:${o.subjectId}:${o.academicYear}:${o.semester}`) || [];
        return { ...o, allocations: allocs };
      });
      const matchesProg = matchesAll(progCtx);
      const matchingOffs = terms.length > 0
        ? offs
            .map((o) => {
              const offCtx = [...progCtx, o.subjectCode, o.subjectName, `sem ${o.semester}`, o.academicYear];
              const matchingAllocs = o.allocations.filter((al) =>
                matchesAll([...offCtx, al.teacherName, al.teacherSapId, `div ${al.division}`, al.batch, al.type])
              );
              if (matchingAllocs.length > 0) {
                return { ...o, allocations: matchingAllocs };
              }
              if (matchesAll(offCtx)) {
                return o;
              }
              return null;
            })
            .filter(Boolean)
        : offs;

      const keptOffs = matchesProg && matchingOffs.length === 0 && offs.length === 0 ? offs : matchingOffs;
      if (terms.length > 0 && !matchesProg && keptOffs.length === 0) return;
      if (yearFilter && offs.length === 0) return;

      const enrichedProg = {
        ...p,
        offerings: terms.length > 0 ? matchingOffs : offs,
        groups: groupsByProg.get(p.id) || [],
      };
      if (!progsByCollege.has(p.collegeId)) progsByCollege.set(p.collegeId, []);
      progsByCollege.get(p.collegeId).push(enrichedProg);
    });

    const collegesByInst = new Map();
    (graph.colleges || []).forEach((c) => {
      const inst = instById.get(c.institutionId);
      const org = inst ? orgById.get(inst.organizationId) : null;
      const progs = progsByCollege.get(c.id) || [];
      const matchesCol = matchesAll([org?.code, org?.name, inst?.code, inst?.name, c.code, c.name]);
      if ((terms.length > 0 || yearFilter) && progs.length === 0 && !matchesCol) return;
      if (yearFilter && progs.length === 0) return;

      const enrichedCol = {
        ...c,
        programmes: progs,
        offeringCount: progs.reduce((sum, p) => sum + p.offerings.length, 0),
      };
      if (!collegesByInst.has(c.institutionId)) collegesByInst.set(c.institutionId, []);
      collegesByInst.get(c.institutionId).push(enrichedCol);
    });

    const instsByOrg = new Map();
    (graph.institutions || []).forEach((inst) => {
      const org = orgById.get(inst.organizationId);
      const cols = collegesByInst.get(inst.id) || [];
      const matchesInst = matchesAll([org?.code, org?.name, inst.code, inst.name]);
      if ((terms.length > 0 || yearFilter) && cols.length === 0 && !matchesInst) return;
      if (yearFilter && cols.length === 0) return;

      const enrichedInst = {
        ...inst,
        colleges: cols,
        programmeCount: cols.reduce((sum, c) => sum + c.programmes.length, 0),
        offeringCount: cols.reduce((sum, c) => sum + c.offeringCount, 0),
      };
      if (!instsByOrg.has(inst.organizationId)) instsByOrg.set(inst.organizationId, []);
      instsByOrg.get(inst.organizationId).push(enrichedInst);
    });

    const orgs = (graph.organizations || [])
      .filter((o) => !orgFilter || o.id === orgFilter)
      .map((org) => {
        const insts = instsByOrg.get(org.id) || [];
        const matchesOrg = matchesAll([org.code, org.name]);
        if ((terms.length > 0 || yearFilter) && insts.length === 0 && !matchesOrg) return null;
        if (yearFilter && insts.length === 0) return null;
        return {
          ...org,
          institutions: insts,
          programmeCount: insts.reduce((sum, i) => sum + i.programmeCount, 0),
          offeringCount: insts.reduce((sum, i) => sum + i.offeringCount, 0),
        };
      })
      .filter(Boolean);

    const totalProgs = orgs.reduce((s, o) => s + o.programmeCount, 0);
    const totalOffs = orgs.reduce((s, o) => s + o.offeringCount, 0);

    return {
      organizations: orgs,
      totalProgs,
      totalOffs,
    };
  }, [graph, search, orgFilter, yearFilter]);

  function toggleNode(key) {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function openInAdmin(tabKey, detailText) {
    if (tabKey) {
      sessionStorage.setItem("admin_prefill_tab", tabKey);
    }
    if (detailText) {
      sessionStorage.setItem("admin_prefill_search", String(detailText).trim());
    }
    onNavigate?.("/admin");
  }

  async function toggleOfferingActive(off) {
    const nextActive = !off.isActive;
    setGraph((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        offerings: prev.offerings.map((o) =>
          o.id === off.id ? { ...o, isActive: nextActive } : o
        ),
      };
    });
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
      setGraph((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          offerings: prev.offerings.map((o) =>
            o.id === off.id ? { ...o, isActive: !nextActive } : o
          ),
        };
      });
    }
  }

  function expandAll() {
    if (!treeData) return;
    const next = { "year:root": true };
    treeData.organizations.forEach((o) => {
      next[`org:${o.id}`] = true;
      o.institutions.forEach((i) => {
        next[`inst:${i.id}`] = true;
        i.colleges.forEach((c) => {
          next[`college:${c.id}`] = true;
          c.programmes.forEach((p) => {
            next[`prog:${p.id}`] = true;
            p.offerings.forEach((o) => {
              next[`off:${o.id}`] = true;
            });
          });
        });
      });
    });
    setExpanded(next);
  }

  function collapseAll() {
    setExpanded({ "year:root": true });
  }

  const isOpen = (key) => Boolean(expanded[key] || search.trim());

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
              {graph
                ? `${graph.organizations.length} organizations · ${graph.institutions.length} institutes · ${graph.colleges.length} schools · ${graph.programmes.length} programmes · ${graph.offerings.length} subject offerings`
                : "Organization, institute, school, programme, and subject offering tree"}
            </p>
          </div>
        </div>
        <div className="hg-header-actions">
          <button type="button" className="hg-btn secondary" onClick={() => onNavigate?.("/admin/graph")}>
            Relationship Graph
          </button>
          <button type="button" className="hg-btn secondary" onClick={() => onNavigate?.("/admin/program")}>
            Programmes
          </button>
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
            {(graph?.organizations || []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by academic year"
            className="hg-select"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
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
          ) : !treeData || treeData.organizations.length === 0 ? (
            <p className="hg-empty">No hierarchy records match your current filters.</p>
          ) : (
            <div className="hg-tree">
              <div className="hg-node-wrap">
                <div className="hg-row hg-row-root tier-year">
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
                    {treeData.organizations.map((org) => {
                      const orgKey = `org:${org.id}`;
                      const orgOpen = isOpen(orgKey);
                      return (
                        <div key={org.id} className="hg-node-wrap">
                          <div className="hg-row tier-org">
                            <button
                              type="button"
                              className="hg-chevron-btn"
                              aria-expanded={orgOpen}
                              aria-label={`Toggle ${org.name}`}
                              onClick={() => toggleNode(orgKey)}
                            >
                              <ChevronIcon open={orgOpen} />
                            </button>
                            <span className="hg-row-icon">
                              <TierIcon tier="org" />
                            </span>
                            <button
                              type="button"
                              className="hg-row-title"
                              onClick={() => openInAdmin("organizations", org.code || org.name)}
                            >
                              {org.name}
                            </button>
                            <span className="hg-pill">Org: {org.code}</span>
                          </div>

                          {orgOpen && org.institutions.length > 0 && (
                            <div className="hg-children">
                              {org.institutions.map((inst) => {
                                const instKey = `inst:${inst.id}`;
                                const instOpen = isOpen(instKey);
                                return (
                                  <div key={inst.id} className="hg-node-wrap">
                                    <div className="hg-row tier-inst">
                                      <button
                                        type="button"
                                        className="hg-chevron-btn"
                                        aria-expanded={instOpen}
                                        aria-label={`Toggle ${inst.name}`}
                                        onClick={() => toggleNode(instKey)}
                                      >
                                        <ChevronIcon open={instOpen} />
                                      </button>
                                      <span className="hg-row-icon">
                                        <TierIcon tier="inst" />
                                      </span>
                                      <button
                                        type="button"
                                        className="hg-row-title"
                                        onClick={() => openInAdmin("institutions", inst.code || inst.name)}
                                      >
                                        {inst.name}
                                      </button>
                                      <span className="hg-pill">{inst.code}</span>
                                    </div>

                                    {instOpen && inst.colleges.length > 0 && (
                                      <div className="hg-children">
                                        {inst.colleges.map((col) => {
                                          const colKey = `college:${col.id}`;
                                          const colOpen = isOpen(colKey);
                                          return (
                                            <div key={col.id} className="hg-node-wrap">
                                              <div className="hg-row tier-college">
                                                <button
                                                  type="button"
                                                  className="hg-chevron-btn"
                                                  aria-expanded={colOpen}
                                                  aria-label={`Toggle ${col.name}`}
                                                  onClick={() => toggleNode(colKey)}
                                                >
                                                  <ChevronIcon open={colOpen} />
                                                </button>
                                                <span className="hg-row-icon">
                                                  <TierIcon tier="college" />
                                                </span>
                                                <button
                                                  type="button"
                                                  className="hg-row-title"
                                                  onClick={() => openInAdmin("colleges", col.code || col.name)}
                                                >
                                                  {col.name} ({col.code})
                                                </button>
                                                <span className="hg-pill">{col.code}</span>
                                              </div>

                                              {colOpen && col.programmes.length > 0 && (
                                                <div className="hg-children">
                                                  {col.programmes.map((prog) => {
                                                    const progKey = `prog:${prog.id}`;
                                                    const progOpen = isOpen(progKey);
                                                    return (
                                                      <div key={prog.id} className="hg-node-wrap">
                                                        <div className="hg-row tier-prog">
                                                          <button
                                                            type="button"
                                                            className="hg-chevron-btn"
                                                            aria-expanded={progOpen}
                                                            aria-label={`Toggle ${prog.name}`}
                                                            onClick={() => toggleNode(progKey)}
                                                          >
                                                            <ChevronIcon open={progOpen} />
                                                          </button>
                                                          <span className="hg-row-icon">
                                                            <TierIcon tier="prog" />
                                                          </span>
                                                          <button
                                                            type="button"
                                                            className="hg-row-title"
                                                            onClick={() => openInAdmin("programmes", prog.code || prog.name)}
                                                          >
                                                            {prog.name}
                                                          </button>
                                                          <span className="hg-pill">{prog.code}</span>
                                                        </div>

                                                        {progOpen && prog.offerings.length > 0 && (
                                                          <div className="hg-children">
                                                            {prog.offerings.map((off) => {
                                                              const offKey = `off:${off.id}`;
                                                              const offOpen = isOpen(offKey);
                                                              return (
                                                                <div key={off.id} className="hg-node-wrap">
                                                                  <div className="hg-row tier-subject">
                                                                    <button
                                                                      type="button"
                                                                      className="hg-chevron-btn"
                                                                      aria-expanded={offOpen}
                                                                      aria-label={`Toggle ${off.subjectName}`}
                                                                      onClick={() => toggleNode(offKey)}
                                                                    >
                                                                      <ChevronIcon open={offOpen} />
                                                                    </button>
                                                                    <span className="hg-row-icon hg-row-icon-boxed">
                                                                      <TierIcon tier="subject" />
                                                                    </span>
                                                                    <button
                                                                      type="button"
                                                                      className="hg-row-title"
                                                                      onClick={() =>
                                                                        openInAdmin("offerings", off.subjectCode || off.subjectName)
                                                                      }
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
                                                                        onClick={() =>
                                                                          setSelectedNode({
                                                                            tier: "Subject Offering",
                                                                            name: off.subjectName,
                                                                            code: off.subjectCode,
                                                                            ...off,
                                                                          })
                                                                        }
                                                                      >
                                                                        <EyeIcon />
                                                                      </button>
                                                                      <button
                                                                        type="button"
                                                                        role="switch"
                                                                        aria-checked={Boolean(off.isActive)}
                                                                        aria-label={`Toggle ${off.subjectCode} active`}
                                                                        className="hg-switch"
                                                                        onClick={() => toggleOfferingActive(off)}
                                                                      />
                                                                    </div>
                                                                  </div>

                                                                  {offOpen && off.allocations.length > 0 && (
                                                                    <div className="hg-children">
                                                                      {off.allocations.map((al) => (
                                                                        <div key={al.id} className="hg-node-wrap">
                                                                          <div className="hg-row tier-teacher">
                                                                            <span className="hg-row-icon">
                                                                              <TierIcon tier="teacher" />
                                                                            </span>
                                                                            <button
                                                                              type="button"
                                                                              className="hg-row-title"
                                                                              onClick={() =>
                                                                                openInAdmin(
                                                                                  "users",
                                                                                  al.teacherSapId || al.teacherName
                                                                                )
                                                                              }
                                                                            >
                                                                              {al.teacherName}
                                                                            </button>
                                                                            <span className="hg-pill">{al.teacherSapId}</span>
                                                                            <span className="hg-pill hg-pill-neutral">
                                                                              Div {al.division} · {al.batch} · {al.type}
                                                                            </span>
                                                                          </div>
                                                                        </div>
                                                                      ))}
                                                                    </div>
                                                                  )}
                                                                </div>
                                                              );
                                                            })}
                                                          </div>
                                                        )}
                                                      </div>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {selectedNode && (
        <div className="hg-modal-backdrop" onClick={() => setSelectedNode(null)}>
          <div
            className="hg-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedNode.tier} details`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="hg-modal-head">
              <div>
                <span className="hg-modal-tier">{selectedNode.tier}</span>
                <h2>{selectedNode.name}</h2>
              </div>
              <button
                type="button"
                className="hg-modal-close"
                aria-label="Close details"
                onClick={() => setSelectedNode(null)}
              >
                ×
              </button>
            </div>
            <div className="hg-modal-grid">
              {selectedNode.code && (
                <div>
                  <small>Code</small>
                  <strong>{selectedNode.code}</strong>
                </div>
              )}
              <div>
                <small>ID</small>
                <strong>{selectedNode.id}</strong>
              </div>
              {selectedNode.academicYear && (
                <div>
                  <small>Academic Year</small>
                  <strong>{selectedNode.academicYear}</strong>
                </div>
              )}
              {selectedNode.semester !== undefined && (
                <div>
                  <small>Semester</small>
                  <strong>Semester {selectedNode.semester}</strong>
                </div>
              )}
              {selectedNode.level && (
                <div>
                  <small>Level</small>
                  <strong>{selectedNode.level}</strong>
                </div>
              )}
              {selectedNode.deliveryMode && (
                <div>
                  <small>Delivery Mode</small>
                  <strong>{selectedNode.deliveryMode}</strong>
                </div>
              )}
            </div>
            {Array.isArray(selectedNode.allocations) && selectedNode.allocations.length > 0 && (
              <div className="hg-modal-section">
                <h3>Faculty Allocations</h3>
                <ul>
                  {selectedNode.allocations.map((al) => (
                    <li key={al.id}>
                      <strong>{al.teacherName}</strong> ({al.teacherSapId}) — Div {al.division} /{" "}
                      {al.batch} · {al.type}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminHierarchy;
