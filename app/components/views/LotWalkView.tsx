"use client";

import type { LotWalkPhoto } from "@/app/lib/types";
import { useDashboard } from "@/app/dashboard-context";

function photoUrl(photo: LotWalkPhoto) {
  return `/api/lot-walk/photos/${photo.id}`;
}

function PhotoFileButton({ label, capture = false, multiple = false, disabled, onFiles }: {
  label: string;
  capture?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  return (
    <label className={`lot-file-button${capture ? " primary" : ""}`}>
      {label}
      <input
        type="file"
        accept="image/*,.heic,.heif"
        aria-label={label}
        capture={capture ? "environment" : undefined}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

export default function LotWalkView() {
  const {
    lotWalkAudits,
    lotWalkUploading,
    lotWalkProgress,
    lotWalkTransferred,
    lotWalkUploadSize,
    lotWalkUploadName,
    lotWalkUploadComplete,
    lotWalkUploadKind,
    lotWalkUploadSaved,
    lotWalkError,
    lotWalkSelectedId,
    lotWalkDetail,
    lotWalkDetailLoading,
    lotWalkPhotos,
    lotWalkPhotoViewer,
    setLotWalkPhotoViewer,
    lotWalkPhotoBusyId,
    lotWalkPhotoMessage,
    lotWalkResultInput,
    setLotWalkResultInput,
    lotWalkResultMessage,
    lotWalkRoInputs,
    setLotWalkRoInputs,
    lotWalkAssigningIndex,
    repairOrders,
    refreshLotWalkAudits,
    uploadLotWalkVideo,
    uploadLotWalkPhotos,
    openLotWalkDetail,
    closeLotWalk,
    saveLotWalkResult,
    assignLotWalkRo,
    markLotWalkFixed,
    deleteLotWalkPhoto,
    saveLotWalkPhotoCaption,
    lotWalkRoLink
  } = useDashboard();

  function uploadStatus() {
    if (!(lotWalkUploading || lotWalkUploadComplete || lotWalkError) || !lotWalkUploadName) return null;
    const photos = lotWalkUploadKind === "photos";
    const status = lotWalkUploadComplete
      ? (photos ? "Pictures saved" : "Upload complete")
      : lotWalkError
        ? (photos && lotWalkUploadSaved > 0 ? `${lotWalkUploadSaved} saved` : photos ? "Picture upload failed" : "Upload failed")
        : photos
          ? "Uploading pictures…"
          : lotWalkTransferred >= lotWalkUploadSize
            ? "Finalizing video…"
            : "Uploading video…";
    const detail = photos
      ? `${lotWalkTransferred} of ${lotWalkUploadSize} ${lotWalkUploadSize === 1 ? "picture" : "pictures"}`
      : `${(lotWalkTransferred / (1024 * 1024)).toFixed(1)} MB of ${(lotWalkUploadSize / (1024 * 1024)).toFixed(1)} MB transferred`;
    return (
      <div className={`lot-upload-progress ${lotWalkError ? "failed" : lotWalkUploadComplete ? "complete" : ""}`} role="status" aria-live="polite">
        <div className="lot-upload-progress-head">
          <div><strong>{lotWalkUploadName}</strong><span>{status}</span></div>
          <b>{lotWalkProgress}%</b>
        </div>
        <div className="lot-upload-track" aria-label={`Upload ${lotWalkProgress}% complete`}>
          <span style={{ width: `${lotWalkProgress}%` }} />
        </div>
        <small>{detail}</small>
      </div>
    );
  }

  function removePhoto(photo: LotWalkPhoto) {
    if (lotWalkPhotoBusyId === photo.id) return;
    if (window.confirm("Remove this picture from the lot walk?")) deleteLotWalkPhoto(photo.id);
  }

  const viewer = lotWalkPhotoViewer as LotWalkPhoto | null;

  return (
    <section className="leads-page">
      <div className="page-heading">
        <div>
          <p className="panel-kicker">TRI-WEEKLY LOT WALK</p>
          <h2>Lot Walk Audit</h2>
          <p>Upload a walk-through video, or add pictures from your phone while you walk the lot.</p>
        </div>
        <div className="lead-summary">
          <strong>{lotWalkAudits.length}</strong>
          <span>audits on file</span>
        </div>
      </div>

      <div className="audit-note">
        <strong>How this works</strong>
        <span>Pictures stay on the walk so you can review them here. A video is still read in a Claude session, and those results show up on the same walk.</span>
      </div>

      <div className="lead-toolbar lot-walk-toolbar">
        <PhotoFileButton label="Take photo" capture disabled={lotWalkUploading} onFiles={(files) => uploadLotWalkPhotos(files, null)} />
        <PhotoFileButton label="Photo library" multiple disabled={lotWalkUploading} onFiles={(files) => uploadLotWalkPhotos(files, null)} />
        <label className="lot-file-button">
          Upload video
          <input
            type="file"
            accept="video/*"
            aria-label="Upload video"
            disabled={lotWalkUploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) uploadLotWalkVideo(file);
              event.target.value = "";
            }}
          />
        </label>
        <button type="button" onClick={() => refreshLotWalkAudits()} disabled={lotWalkUploading}>Refresh</button>
      </div>
      <p className="lot-walk-hint">Take a photo or choose pictures from your library. That starts a lot walk. Open a walk to add more pictures to it.</p>
      {uploadStatus()}
      {lotWalkError && <p className="credential-error">{lotWalkError}</p>}

      <div className="job-table">
        <div className="job-table-head"><span>Uploaded</span><span>File</span><span>Status</span><span>Summary</span><span></span></div>
        {lotWalkAudits.map((audit) => {
          const photos = (audit.photos ?? []) as LotWalkPhoto[];
          const extra = Math.max(0, photos.length - 4);
          return (
            <article className="job-row" key={audit.id}>
              <div><strong>{new Date(audit.createdAt).toLocaleString()}</strong></div>
              <div>
                <strong>{audit.videoFilename || "Pictures"}</strong>
                <small>
                  {audit.videoSize > 0 ? `${(audit.videoSize / (1024 * 1024)).toFixed(1)} MB` : "No video"}
                  {audit.photoCount ? ` · ${audit.photoCount} picture${audit.photoCount === 1 ? "" : "s"}` : ""}
                </small>
                {photos.length > 0 && (
                  <div className="lot-photo-strip">
                    {photos.slice(0, 4).map((photo) => (
                      <button type="button" key={photo.id} onClick={() => setLotWalkPhotoViewer(photo)} aria-label={`View ${photo.caption || photo.filename}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photoUrl(photo)} alt={photo.caption || photo.filename} loading="lazy" />
                      </button>
                    ))}
                    {extra > 0 && <button type="button" className="lot-photo-more" onClick={() => openLotWalkDetail(audit.id)}>+{extra}</button>}
                  </div>
                )}
              </div>
              <div><strong>{audit.status}</strong>{audit.errorDetail && <small>{audit.errorDetail}</small>}</div>
              <div>
                {audit.summary ? (
                  <small>
                    {audit.summary.vehiclesSeen ?? 0} seen · {audit.summary.matched ?? 0} matched · {audit.summary.needsManualId ?? 0} need manual ID
                  </small>
                ) : (
                  <small>{audit.status === "complete" ? "No summary" : "Waiting on analysis"}</small>
                )}
              </div>
              <div>
                <button type="button" onClick={() => openLotWalkDetail(audit.id)}>View</button>
              </div>
            </article>
          );
        })}
        {!lotWalkAudits.length && <div className="empty-leads"><strong>No lot walks yet</strong><p>Upload a video or add pictures from the lot.</p></div>}
      </div>

      {lotWalkSelectedId && (
        <div className="modal-backdrop" role="presentation" onMouseDown={closeLotWalk}>
          <section className="setup-modal lot-walk-modal" role="dialog" aria-modal="true" aria-labelledby="lot-walk-results-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="modal-close" type="button" onClick={closeLotWalk} aria-label="Close">×</button>
            <header className="lot-review-header">
              <div><p className="panel-kicker">LOT WALK AUDIT #{lotWalkSelectedId}</p><h2 id="lot-walk-results-title">Lot Walk Review</h2></div>
              {lotWalkDetail?.summary && <div className="lot-review-total"><strong>{lotWalkDetail.summary.vehiclesSeen ?? 0}</strong><span>vehicles seen</span></div>}
            </header>
            {lotWalkDetailLoading ? (
              <p className="modal-intro">Loading…</p>
            ) : (
              <div className="lot-review-content">
                {lotWalkUploadKind === "photos" ? uploadStatus() : null}
                {lotWalkError && <p className="credential-error">{lotWalkError}</p>}
                <section className="lot-photo-section" data-testid="lot-walk-photos">
                  <div className="lot-photo-heading">
                    <div>
                      <h3>Pictures</h3>
                      <p>{lotWalkPhotos.length ? `${lotWalkPhotos.length} on this walk` : "None yet. Take a picture while you walk the lot."}</p>
                    </div>
                    <div className="lot-photo-actions">
                      <PhotoFileButton label="Take photo" capture disabled={lotWalkUploading} onFiles={(files) => uploadLotWalkPhotos(files, lotWalkSelectedId)} />
                      <PhotoFileButton label="Photo library" multiple disabled={lotWalkUploading} onFiles={(files) => uploadLotWalkPhotos(files, lotWalkSelectedId)} />
                    </div>
                  </div>
                  {lotWalkPhotoMessage && <p className="credential-error">{lotWalkPhotoMessage}</p>}
                  {lotWalkPhotos.length > 0 && (
                    <div className="lot-photo-gallery">
                      {lotWalkPhotos.map((photo: LotWalkPhoto) => (
                        <article className="lot-photo-card" key={photo.id}>
                          <button type="button" className="lot-photo-open" onClick={() => setLotWalkPhotoViewer(photo)} aria-label={`View ${photo.caption || photo.filename}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photoUrl(photo)} alt={photo.caption || photo.filename} loading="lazy" />
                          </button>
                          <input
                            key={`${photo.id}:${photo.caption}`}
                            aria-label={`Vehicle or note for ${photo.filename}`}
                            placeholder="Vehicle or note"
                            maxLength={120}
                            defaultValue={photo.caption}
                            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                            onBlur={(event) => {
                              const next = event.target.value.trim();
                              if (next !== photo.caption) saveLotWalkPhotoCaption(photo.id, next);
                            }}
                          />
                          <button type="button" className="lot-photo-remove" disabled={lotWalkPhotoBusyId === photo.id} onClick={() => removePhoto(photo)}>
                            {lotWalkPhotoBusyId === photo.id ? "Removing…" : "Remove"}
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                {lotWalkDetail ? (
                  <>
                    {lotWalkDetail.summary && (
                      <div className="lot-review-summary" aria-label="Lot walk summary">
                        <article className="matched"><strong>{lotWalkDetail.summary.matched ?? 0}</strong><span>Matched to RO</span></article>
                        <article className="warning"><strong>{lotWalkDetail.summary.staleRos ?? 0}</strong><span>Stale ROs</span></article>
                        <article className="review"><strong>{lotWalkDetail.summary.needsManualId ?? 0}</strong><span>Need review</span></article>
                        <article><strong>{lotWalkDetail.summary.notCheckedIn ?? 0}</strong><span>Not checked in</span></article>
                      </div>
                    )}
                    {lotWalkDetail.notes && <p className="lot-review-notes">{lotWalkDetail.notes}</p>}
                    {lotWalkDetail.actionList?.length ? (
                      <div className="lot-review-groups">
                        {[
                          { key: "urgent", title: "Fix these first", items: lotWalkDetail.actionList.filter((item) => item.priority === "critical" || item.priority === "warning") },
                          { key: "review", title: "Vehicles needing identification", items: lotWalkDetail.actionList.filter((item) => item.priority === "review") },
                          { key: "good", title: "Confirmed okay", items: lotWalkDetail.actionList.filter((item) => item.priority === "good") },
                        ].filter((group) => group.items.length).map((group) => (
                          <section className={`lot-review-group ${group.key}`} key={group.key}>
                            <div className="lot-review-group-title"><h3>{group.title}</h3><span>{group.items.length}</span></div>
                            <div className="finding-list">
                              {group.items.map((item, index) => {
                                const itemIndex = lotWalkDetail.actionList!.indexOf(item);
                                const tekmetricUrl = lotWalkRoLink(item);
                                return (
                                  <article className={`finding ${item.priority}`} key={`${group.key}-${index}`}>
                                    <span>{item.priority === "critical" ? "urgent" : item.priority}</span>
                                    <div>
                                      <strong>{item.vehicle || (item.roNumber ? `RO #${item.roNumber}` : "Unidentified vehicle")}</strong>
                                      <p className="finding-problem">{item.problem}</p>
                                      <p className="finding-action"><b>Next:</b> {item.recommendedAction}</p>
                                      {(item.roNumber || item.customer || item.serviceWriter) && <small>{[item.roNumber ? `RO #${item.roNumber}` : "", item.customer, item.serviceWriter].filter(Boolean).join(" · ")}</small>}
                                      <div className="lot-finding-controls">
                                        {tekmetricUrl && <a href={tekmetricUrl} target="_blank" rel="noreferrer">Open in Tekmetric ↗</a>}
                                        {item.priority !== "good" && (
                                          <button className="lot-fixed-button" disabled={lotWalkAssigningIndex === itemIndex} onClick={() => markLotWalkFixed(itemIndex)}>
                                            {lotWalkAssigningIndex === itemIndex ? "Saving…" : "✓ Mark Fixed"}
                                          </button>
                                        )}
                                        {!item.roNumber && (
                                          <div className="lot-ro-assign">
                                            <input
                                              aria-label={`RO number for ${item.vehicle || "unidentified vehicle"}`}
                                              inputMode="numeric"
                                              list="lot-walk-ro-options"
                                              placeholder="Enter RO number"
                                              value={lotWalkRoInputs[itemIndex] || ""}
                                              onChange={(event) => setLotWalkRoInputs((current) => ({ ...current, [itemIndex]: event.target.value }))}
                                              onKeyDown={(event) => { if (event.key === "Enter") void assignLotWalkRo(itemIndex); }}
                                            />
                                            <button disabled={!lotWalkRoInputs[itemIndex]?.trim() || lotWalkAssigningIndex === itemIndex} onClick={() => assignLotWalkRo(itemIndex)}>
                                              {lotWalkAssigningIndex === itemIndex ? "Assigning…" : "Assign RO"}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          </section>
                        ))}
                      </div>
                    ) : (
                      <p className="modal-intro">No results yet — this video hasn&apos;t been processed.</p>
                    )}
                  </>
                ) : (
                  <p className="modal-intro">No video analysis yet. Pictures on this walk stay here for review.</p>
                )}
                <datalist id="lot-walk-ro-options">
                  {repairOrders.map((order) => <option key={order.roNumber} value={order.roNumber}>{order.customer} — {order.vehicle}</option>)}
                </datalist>
                {lotWalkResultMessage && <p className="lot-review-message" role="status">{lotWalkResultMessage}</p>}
                <details className="lot-result-entry">
                  <summary>Save reviewed analysis</summary>
                  <textarea
                    aria-label="Reviewed analysis JSON"
                    placeholder="Paste the reviewed lot-walk result JSON"
                    value={lotWalkResultInput}
                    onChange={(event) => setLotWalkResultInput(event.target.value)}
                  />
                  <button disabled={!lotWalkResultInput.trim()} onClick={saveLotWalkResult}>Save analysis</button>
                  {lotWalkResultMessage && <small>{lotWalkResultMessage}</small>}
                </details>
              </div>
            )}
          </section>
        </div>
      )}

      {viewer && (
        <div className="modal-backdrop lot-photo-lightbox" role="presentation" onMouseDown={() => setLotWalkPhotoViewer(null)}>
          <figure role="dialog" aria-modal="true" aria-label={viewer.caption || viewer.filename} onMouseDown={(event) => event.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(viewer)} alt={viewer.caption || viewer.filename} />
            <figcaption>
              <span>{viewer.caption || viewer.filename}</span>
              <div>
                <a href={photoUrl(viewer)} target="_blank" rel="noreferrer">Open full size</a>
                <button type="button" disabled={lotWalkPhotoBusyId === viewer.id} onClick={() => removePhoto(viewer)}>
                  {lotWalkPhotoBusyId === viewer.id ? "Removing…" : "Remove"}
                </button>
                <button type="button" onClick={() => setLotWalkPhotoViewer(null)}>Close</button>
              </div>
            </figcaption>
          </figure>
        </div>
      )}
    </section>
  );
}
