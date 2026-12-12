import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ImagePlus, Images, Trash2 } from "lucide-react";
import { EmptyState, Modal, Spinner, timeAgo, useToast } from "@/components/ui";
import { shrink } from "@/lib/receipts";
import { errorMessage, reportError, rpc, supabase } from "@/lib/supabase";
import type { TripPhoto } from "@/lib/types";
import { useTripContext } from "./TripLayout";

const BUCKET = "trip-photos";

/** Signed links for private photos, refreshed when the list changes. */
function useSignedUrls(paths: string[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = paths.join("|");
  useEffect(() => {
    if (!paths.length) return;
    let live = true;
    const missing = paths.filter((p) => !urls[p]);
    if (!missing.length) return;
    supabase.storage.from(BUCKET).createSignedUrls(missing, 60 * 60).then(({ data }) => {
      if (!live || !data) return;
      setUrls((u) => { const n = { ...u }; for (const d of data) if (d.signedUrl && d.path) n[d.path] = d.signedUrl; return n; });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return urls;
}

export function Photos() {
  const { trip, photos, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [caption, setCaption] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [who, setWho] = useState<string>("all");
  const shown = useMemo(() => photos.filter((p) => who === "all" || p.uploaded_by_member === who), [photos, who]);
  const urls = useSignedUrls(shown.map((p) => p.path));
  if (!trip) return null;
  const uploaders = [...new Set(photos.map((p) => p.uploaded_by_member))];

  async function upload(files: FileList | null) {
    if (!files?.length || !trip) return;
    const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, 30);
    if (!list.length) { toast("Pick photos (JPG, PNG, HEIC…)", "error"); return; }
    setUploading({ done: 0, total: list.length });
    let failed = 0;
    for (const f of list) {
      try {
        const body = await shrink(f, 2400);
        const type = body.type || f.type;
        const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : type === "image/gif" ? "gif" : /hei[cf]/.test(type) ? "heic" : "jpg";
        const path = `${trip.id}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: type });
        if (error) throw new Error(/not found/i.test(error.message) ? "The photo album isn't switched on yet. The site owner needs to run the latest database update." : error.message);
        await rpc("add_trip_photo", { p_trip: trip.id, p_path: path, p_caption: caption || null });
      } catch (e) {
        failed++;
        reportError("photo_upload", e);
        if (failed === 1) toast(errorMessage(e), "error");
      }
      setUploading((u) => (u ? { ...u, done: u.done + 1 } : u));
    }
    setUploading(null); setCaption("");
    if (failed < list.length) toast(`Added ${list.length - failed} photo${list.length - failed === 1 ? "" : "s"} to the album`);
    await reload();
  }

  async function remove(p: TripPhoto) {
    try {
      const path = await rpc<string>("delete_trip_photo", { p_photo: p.id });
      await supabase.storage.from(BUCKET).remove([path]);
      setOpen(null); toast("Photo deleted"); await reload();
    } catch (e) { toast(errorMessage(e), "error"); }
  }

  const current = open != null ? shown[open] : null;
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Photo album</h2>
          <p className="text-sm text-slate-500">Everyone's trip photos in one place. Only people in this trip can see them.</p>
        </div>
        {me && (
          <label className={`btn-primary shrink-0 cursor-pointer py-2 text-sm ${uploading ? "pointer-events-none opacity-70" : ""}`}>
            {uploading ? <><Spinner /> {uploading.done}/{uploading.total}</> : <><ImagePlus size={15} /> Add photos</>}
            <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      {me && <input className="input mb-4" maxLength={300} placeholder="Caption for the next photos you add (optional)" value={caption} onChange={(e) => setCaption(e.target.value)} />}

      {photos.length === 0 ? (
        <EmptyState icon={<Images size={28} />} title="No photos yet" body="Add the first ones. You can pick lots at once, and big phone photos are shrunk automatically." />
      ) : (
        <>
          {uploaders.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {["all", ...uploaders].map((id) => (
                <button key={id} type="button" onClick={() => setWho(id)}
                  className={`chip px-3 py-1.5 text-xs ${who === id ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
                  {id === "all" ? `Everyone (${photos.length})` : `${memberName(id)} (${photos.filter((p) => p.uploaded_by_member === id).length})`}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
            {shown.map((p, i) => (
              <button key={p.id} type="button" onClick={() => setOpen(i)} className="group relative aspect-square overflow-hidden rounded-lg bg-slate-100">
                {urls[p.path] ? <img src={urls[p.path]} alt={p.caption ?? ""} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                  : <div className="flex h-full items-center justify-center"><Spinner /></div>}
              </button>
            ))}
          </div>
        </>
      )}

      <Modal open={!!current} onClose={() => setOpen(null)} title={current?.caption || "Photo"} wide>
        {current && (
          <div>
            <div className="relative flex items-center justify-center rounded-xl bg-slate-900">
              {urls[current.path] ? <img src={urls[current.path]} alt={current.caption ?? ""} className="max-h-[65vh] w-auto rounded-xl" /> : <div className="p-20"><Spinner /></div>}
              {open! > 0 && <button type="button" aria-label="Previous" className="absolute left-2 rounded-full bg-white/80 p-2" onClick={() => setOpen(open! - 1)}><ChevronLeft size={18} /></button>}
              {open! < shown.length - 1 && <button type="button" aria-label="Next" className="absolute right-2 rounded-full bg-white/80 p-2" onClick={() => setOpen(open! + 1)}><ChevronRight size={18} /></button>}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-600">
              <span className="flex-1">Added by {memberName(current.uploaded_by_member)} · {timeAgo(current.created_at)}</span>
              {urls[current.path] && <a href={urls[current.path]} target="_blank" rel="noreferrer" download className="btn-secondary px-3 py-1.5 text-xs"><Download size={13} /> Download</a>}
              {me && (current.uploaded_by_member === me.id || isOrganizer) && (
                <button type="button" className="btn-danger px-3 py-1.5 text-xs" onClick={() => void remove(current)}><Trash2 size={13} /> Delete</button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
