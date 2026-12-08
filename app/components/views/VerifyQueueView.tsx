"use client";

import { useState } from "react";
import { useDashboard } from "@/app/dashboard-context";
import GpBand from "@/app/components/GpBand";
import { money } from "@/app/lib/format";
import { gpPerHourBand } from "@/app/lib/goals";
import { verifyQueueGpPerHour } from "@/app/lib/verify-queue";
import type { TicketAudit, VerificationRecord } from "@/app/lib/types";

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
    ticketAudits,
  } = useDashboard();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const audits = (ticketAudits ?? []) as TicketAudit[];
  const gpFor = (roNumber: string) => verifyQueueGpPerHour(roNumber, audits);
  const pendingBands = verifyQueue.map((item: { roNumber: string }) => gpPerHourBand(gpFor(item.roNumber)));
  const lowGp = pendingBands.filter((band: string) => band === "low").length;
  const cautionGp = pendingBands.filter((band: string) => band === "caution").length;
  const goodGp = pendingBands.filter((band: string) => band === "good").length;
  const unreadGp = pendingBands.filter((band: string) => band === "unavailable").length;
  return (
    <section className="job-control-page verify-page">
            <div className="page-heading">
              <div>
                <p className="panel-kicker">LIVE TEKMETRIC REVIEW QUEUE</p>
                <h2>Repair Orders Waiting for Verification</h2>
                <p>Every RO becomes required here when its Needs Diag label is removed. It stays open until you click Verified.</p>
              </div>
              <div className="lead-summary">
                <strong>{verifyQueue.length}</strong>
                <span>waiting for verification</span>
                <small>{jobBoardCapturedAt ? `Updated ${new Date(jobBoardCapturedAt).toLocaleString()}` : "Waiting for the reader"}</small>
              </div>
            </div>
            <div className="job-alert-grid verify-summary">
              <article><small>Required</small><strong>{verifyQueue.length}</strong><span>Diagnosed but not verified</span></article>
              <article><small>Missing Verify label</small><strong>{verifyQueue.filter((item) => !item.verifyLabelSeenAt).length}</strong><span>Caught automatically</span></article>
              <article><small>Verified history</small><strong>{verificationHistory.length}</strong><span>Permanent completed record</span></article>
              <article className={lowGp ? "danger" : ""}><small>GP/hr before send</small><strong>{lowGp}</strong><span>{cautionGp} caution · {goodGp} good · {unreadGp} not read</span></article>
              <article><small>Live refresh</small><strong>30s</strong><span>Reader scans about every 2 minutes</span></article>
            </div>
            <div className="verify-tabs" role="tablist" aria-label="Verification records">
              <button className={verificationView === "pending" ? "active" : ""} onClick={() => setVerificationView("pending")}>Needs Verification ({verifyQueue.length})</button>
              <button className={verificationView === "history" ? "active" : ""} onClick={() => setVerificationView("history")}>Verification History ({verificationHistory.length})</button>
            </div>
            {verificationMessage && <p className={`verify-feedback${verificationMessageError ? " error" : ""}`} role="status">{verificationMessage}</p>}
            <div className="verify-list">
              {(visibleVerificationRecords as VerificationRecord[]).map((item) => {
                const gpPerHour = gpFor(item.roNumber);
                const band = gpPerHourBand(gpPerHour);
                return (
                <article className={`verify-card ${item.status === "verified" ? "verified" : ""} gp-${band}`} key={item.id}>
                  <p className="verify-gp" role="status">
                    <GpBand value={gpPerHour} />
                    {item.status === "pending" && band === "low" && <span>Flag this before Verified / Send Estimate.</span>}
                    {item.status === "pending" && band === "caution" && <span>Under the goal. Review before Verified / Send Estimate.</span>}
                    {item.status === "pending" && band === "good" && <span>At the goal. Ready to review.</span>}
                    {item.status === "pending" && band === "unavailable" && <span>Not in the latest ticket audit, so this estimate cannot be graded yet.</span>}
                  </p>
                  <div className="verify-status">
                    <span>{item.status === "verified" ? "VERIFIED" : "REQUIRED"}</span>
                    <small>{item.verifyLabelSeenAt ? "Verify label seen" : "Verify label missing"}</small>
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
                  <div className="verify-amount"><small>Estimate</small><strong>{money.format(item.amount)}</strong><span>{item.status === "verified" ? `${item.verifiedBy || "Dashboard user"} · ${item.verifiedAt ? new Date(item.verifiedAt).toLocaleString() : ""}` : "Waiting for your review"}</span></div>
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
              {!visibleVerificationRecords.length && <div className="empty-leads"><strong>{verificationView === "pending" ? "No repair orders need verification" : "No verified repair orders yet"}</strong><p>{verificationView === "pending" ? "A record will be created when the reader sees a Needs Diag label removed." : "Completed verifications will remain here permanently."}</p></div>}
            </div>
          </section>
  );
}
