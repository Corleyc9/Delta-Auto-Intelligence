"use client";

import { useState } from "react";
import { useDashboard } from "@/app/dashboard-context";
import GpBand from "@/app/components/GpBand";
import { money } from "@/app/lib/format";
import { gpPerHourBand } from "@/app/lib/goals";
import { lowGpPhrase, type VerifyQueueReason } from "@/app/lib/verify-queue";
import type { VerificationRecord } from "@/app/lib/types";

export default function VerifyQueueView() {
  const {
    verificationView,
    setVerificationView,
    jobBoardCapturedAt,
    markVerified,
    verifyQueue,
    verificationHistory,
    visibleVerificationRecords,
    verificationSavingId,
    verificationMessage,
    verificationMessageError,
  } = useDashboard();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const queue = verifyQueue as Array<VerificationRecord & { queueReason?: VerifyQueueReason; gradedGpPerHour?: number | null }>;
  const gpFor = (item: { roNumber: string; gradedGpPerHour?: number | null }) =>
    item.gradedGpPerHour == null ? 0 : item.gradedGpPerHour;
  const pendingBands = queue.map((item) => gpPerHourBand(gpFor(item)));
  const lowGp = queue.filter((item) => item.queueReason === "lowGp" || item.queueReason === "both").length;
  const labeled = queue.filter((item) => item.queueReason === "label" || item.queueReason === "both").length;
  const notGraded = queue.filter((item) => item.gradedGpPerHour == null).length;
  const cautionGp = pendingBands.filter((band: string) => band === "caution").length;
  const goodGp = pendingBands.filter((band: string) => band === "good").length;
  return (
    <section className="job-control-page verify-page">
            <div className="page-heading">
              <div>
                <p className="panel-kicker">LIVE TEKMETRIC REVIEW QUEUE</p>
                <h2>Repair Orders Waiting for Verification</h2>
                <p>An RO is here when Tekmetric currently has a Verify label, or when its estimate GP per hour is under the shop minimum. A rate that has not been read stays visible as not graded and is not counted as low.</p>
              </div>
              <div className="lead-summary">
                <strong>{verifyQueue.length}</strong>
                <span>waiting for verification</span>
                <small>{jobBoardCapturedAt ? `Updated ${new Date(jobBoardCapturedAt).toLocaleString()}` : "Waiting for the reader"}</small>
              </div>
            </div>
            <div className="job-alert-grid verify-summary">
              <article><small>Waiting</small><strong>{verifyQueue.length}</strong><span>Verify label or low GP/hr</span></article>
              <article><small>Verify label</small><strong>{labeled}</strong><span>Current label in Tekmetric</span></article>
              <article><small>History</small><strong>{verificationHistory.length}</strong><span>Verified or auto-cleared</span></article>
              <article className={lowGp ? "danger" : ""}><small>GP/hr before send</small><strong>{lowGp}</strong><span>{cautionGp} caution · {goodGp} good · {notGraded} not graded</span></article>
              <article><small>Live refresh</small><strong>30s</strong><span>Reader scans about every 2 minutes</span></article>
            </div>
            <div className="verify-tabs" role="tablist" aria-label="Verification records">
              <button className={verificationView === "pending" ? "active" : ""} onClick={() => setVerificationView("pending")}>Needs Verification ({verifyQueue.length})</button>
              <button className={verificationView === "history" ? "active" : ""} onClick={() => setVerificationView("history")}>Verification History ({verificationHistory.length})</button>
            </div>
            {verificationMessage && <p className={`verify-feedback${verificationMessageError ? " error" : ""}`} role="status">{verificationMessage}</p>}
            <div className="verify-list">
              {(visibleVerificationRecords as Array<VerificationRecord & { queueReason?: VerifyQueueReason; gradedGpPerHour?: number | null }>).map((item) => {
                const rawGp = "gradedGpPerHour" in item ? item.gradedGpPerHour : item.estimateGpPerHour;
                const shownGp = rawGp == null || rawGp === 0 ? null : rawGp;
                const band = gpPerHourBand(shownGp);
                const reason = item.queueReason;
                return (
                <article className={`verify-card ${item.status === "verified" ? "verified" : ""} gp-${band}`} key={item.id}>
                  <p className="verify-gp" role="status">
                    <GpBand value={shownGp} />
                    {item.status === "pending" && (reason === "lowGp" || reason === "both") && shownGp != null && <span>Flag this before Verified / Send Estimate. {lowGpPhrase(shownGp)}</span>}
                    {item.status === "pending" && (reason === "label" || reason === "both") && <span>Verify label in Tekmetric.</span>}
                    {item.status === "pending" && shownGp == null && <span>not graded</span>}
                    {item.status === "pending" && reason === "notGraded" && <span>Current Tekmetric label was not confirmed.</span>}
                    {item.status === "pending" && band === "caution" && <span>Under the goal. Review before Verified / Send Estimate.</span>}
                    {item.status === "pending" && band === "good" && <span>At the goal. Ready to review.</span>}
                  </p>
                  <div className="verify-status">
                    <span>{item.status === "verified" ? "VERIFIED" : item.status === "cleared" ? "CLEARED" : "REQUIRED"}</span>
                    <small>{reason === "label" || reason === "both" ? "Verify label in Tekmetric" : item.status === "cleared" ? "Auto-cleared" : item.verifyLabelSeenAt ? "Verify label seen earlier" : "Verify label not confirmed"}</small>
                    {item.status === "verified" && (
                      <small className={`tekmetric-label-sync ${item.tekmetricLabelStatus || "idle"}`}>
                        {item.tekmetricLabelStatus === "synced"
                          ? `Tekmetric: ${item.tekmetricLabelTarget || "Verified/Send Estimate"}`
                          : item.tekmetricLabelStatus === "failed"
                            ? `Tekmetric label failed${item.tekmetricLabelError ? `: ${item.tekmetricLabelError}` : ""}`
                            : item.tekmetricLabelStatus === "claimed"
                              ? "Tekmetric label: applying…"
                              : item.tekmetricLabelStatus === "pending"
                                ? "Tekmetric label: waiting for shop reader"
                                : "Tekmetric label: not queued"}
                      </small>
                    )}
                  </div>
                  <div className="verify-main">
                    <a href={item.detailUrl || undefined} target="_blank" rel="noreferrer">RO#{item.roNumber}</a>
                    <strong>{item.customer}</strong>
                    <span>{item.vehicle}</span>
                    <small>Diagnosed {new Date(item.diagnosedAt).toLocaleString()}</small>
                  </div>
                  <div className="verify-owner"><small>Service writer</small><strong>{item.serviceWriter}</strong><span>{item.section}</span></div>
                  <div className="verify-amount"><small>Estimate</small><strong>{money.format(item.amount)}</strong><span>{item.status === "verified" ? `${item.verifiedBy || "Dashboard user"} · ${item.verifiedAt ? new Date(item.verifiedAt).toLocaleString() : ""}` : item.status === "cleared" ? "Cleared from the queue" : "Waiting for your review"}</span></div>
                  <div className="verify-actions">
                    {item.detailUrl ? <a className="verify-open" href={item.detailUrl} target="_blank" rel="noreferrer">Open in Tekmetric →</a> : <span className="verify-open disabled">Link unavailable</span>}
                    {item.status === "pending" && (
                      <button
                        type="button"
                        className="verify-complete"
                        disabled={verificationSavingId === item.id}
                        onClick={() => markVerified(item, notes[item.id] ?? "")}
                      >
                        {verificationSavingId === item.id ? "Saving…" : "✓ Verified"}
                      </button>
                    )}
                  </div>
                  {item.status === "pending" && (
                    <label className="verify-note-field">
                      <span>Optional note</span>
                      <input
                        type="text"
                        maxLength={600}
                        value={notes[item.id] ?? ""}
                        onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                        placeholder="Leave blank if none"
                      />
                    </label>
                  )}
                  {item.verificationNote && <p className="verification-note">Note: {item.verificationNote}</p>}
                </article>
                );
              })}
              {!visibleVerificationRecords.length && <div className="empty-leads"><strong>{verificationView === "pending" ? "No repair orders need verification" : "No verified repair orders yet"}</strong><p>{verificationView === "pending" ? "An RO appears here when Tekmetric has a Verify label, or when a graded estimate is under the GP per hour minimum." : "Verified clicks and auto-cleared repair orders stay here."}</p></div>}
            </div>
          </section>
  );
}
