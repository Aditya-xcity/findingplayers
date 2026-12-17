// Timeline of team actions. Used by the Activity tab and the cross-team summary.
import React from "react";
import { activityText, timeAgo } from "./format.js";

export default function ActivityList({ items, showTeam = false }) {
  return (
    <div>
      {items.map(item => (
        <div className="activity-item" key={item.id}>
          <span className="activity-marker" />
          <div className="activity-copy">
            <b>{activityText(item)}</b>
            <small>
              {item.user ? item.user.name : "Someone"}
              {showTeam && item.team ? ` · ${item.team.name}` : ""} · {timeAgo(item.created_at)}
            </small>
          </div>
        </div>
      ))}
    </div>
  );
}
