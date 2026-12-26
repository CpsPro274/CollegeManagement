import { useEffect, useState } from "react";
import { getUserLevelMeta } from "../utils/userLevel";
import "./ProfilePage.css";

function getInitials(name = "") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function ProfilePage({ user, token, onBack }) {
  const [state, setState] = useState({
    loadedToken: null,
    profile: user,
    academicRecord: null,
    error: "",
  });

  useEffect(() => {
    let ignore = false;
    fetch("/api/auth/profile", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        return { ok: res.ok, body };
      })
      .then(({ ok, body }) => {
        if (ignore) return;
        if (!ok) {
          setState({
            loadedToken: token,
            profile: user,
            academicRecord: null,
            error: body.message || "Failed to load profile.",
          });
          return;
        }
        setState({
          loadedToken: token,
          profile: body.user,
          academicRecord: body.academicRecord,
          error: "",
        });
      })
      .catch(() => {
        if (!ignore) {
          setState({
            loadedToken: token,
            profile: user,
            academicRecord: null,
            error: "Unable to reach server.",
          });
        }
      });

    return () => {
      ignore = true;
    };
  }, [token, user]);

  const loading = state.loadedToken !== token;
  const { profile, academicRecord, error } = state;
  const levelMeta = getUserLevelMeta(profile);

  return (
    <div className="profile-shell">
      <div className="profile-container">
        <div className="profile-top-row">
          <div>
            <h1>My Profile</h1>
            <p className="profile-sub">Personal and academic account details</p>
          </div>
          <button type="button" className="back-btn" onClick={onBack}>
            ← Back to Dashboard
          </button>
        </div>

        {loading ? (
          <div className="profile-card">Loading profile...</div>
        ) : error ? (
          <div className="profile-error" role="alert">{error}</div>
        ) : (
          <div className="profile-card">
            <div className="profile-hero">
              <div className="profile-avatar" aria-hidden="true">
                {getInitials(profile?.name)}
              </div>
              <div>
                <span className="profile-role-badge" data-user-level={levelMeta.key}>
                  {levelMeta.label.toUpperCase()}
                </span>
                <h2>{profile?.name}</h2>
                {profile?.designation && (
                  <p className="profile-designation">{profile.designation}</p>
                )}
              </div>
            </div>

            <div className="profile-grid">
              <div className="profile-item">
                <span className="item-label">SAP ID</span>
                <span className="item-value mono">{profile?.sapId || "—"}</span>
              </div>

              <div className="profile-item">
                <span className="item-label">Email</span>
                <span className="item-value">{profile?.email || "—"}</span>
              </div>

              <div className="profile-item">
                <span className="item-label">Phone</span>
                <span className="item-value">{profile?.phone || "—"}</span>
              </div>

              <div className="profile-item">
                <span className="item-label">Address</span>
                <span className="item-value">{profile?.address || "—"}</span>
              </div>

              {profile?.programmeId && (
                <div className="profile-item">
                  <span className="item-label">Programme</span>
                  <span className="item-value">
                    {profile.programmeId.programmeCode} — {profile.programmeId.name}
                  </span>
                </div>
              )}

              {profile?.role === "student" && academicRecord && (
                <>
                  <div className="profile-item">
                    <span className="item-label">Academic Year</span>
                    <span className="item-value">{academicRecord.academicYear}</span>
                  </div>
                  <div className="profile-item">
                    <span className="item-label">Semester</span>
                    <span className="item-value">Semester {academicRecord.semester}</span>
                  </div>
                  <div className="profile-item">
                    <span className="item-label">Division &amp; Batch</span>
                    <span className="item-value">
                      Div {academicRecord.division || "—"}
                      {academicRecord.batch ? ` • Batch ${academicRecord.batch}` : ""}
                    </span>
                  </div>
                  <div className="profile-item">
                    <span className="item-label">Academic Status</span>
                    <span className="item-value">{academicRecord.status}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default ProfilePage;
