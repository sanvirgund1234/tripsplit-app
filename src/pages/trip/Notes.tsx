import { useState, type FormEvent } from "react";
import { Copy, NotebookPen, Pencil, Pin, Plus, Trash2 } from "lucide-react";
import { EmptyState, Modal, Spinner, timeAgo, useToast } from "@/components/ui";
import { errorMessage, rpc } from "@/lib/supabase";
import type { TripNote } from "@/lib/types";
import { useTripContext } from "./TripLayout";

const IDEAS = ["Flight numbers", "Airbnb address & door code", "Wi-Fi password", "Emergency contacts", "Car rental details", "Dinner reservations"];

/** A shared board for the info everyone keeps asking for in the group chat. */
export function Notes() {
  const { trip, notes, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<TripNote> | null>(null);
  if (!trip) return null;
  const canWrite = trip.status === "active" && !!me;

  async function remove(n: TripNote) {
    try { await rpc("delete_trip_note", { p_note: n.id }); toast("Note deleted"); await reload(); } catch (e) { toast(errorMessage(e), "error"); }
  }
  const copy = async (n: TripNote) => {
    try { await navigator.clipboard.writeText(`${n.title}\n${n.body}`); toast("Copied"); } catch { toast("Couldn't copy", "error"); }
  };

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Trip notes</h2>
          <p className="text-sm text-slate-500">Flight numbers, addresses, door codes, Wi-Fi: the stuff everyone asks for in the group chat, in one place.</p>
        </div>
        {canWrite && <button className="btn-primary py-2 text-sm" onClick={() => setEditing({})}><Plus size={15} /> New note</button>}
      </div>

      {notes.length === 0 ? (
        <EmptyState icon={<NotebookPen size={28} />} title="No notes yet" body="Add the details the group will need on the trip."
          action={canWrite ? <div className="flex flex-wrap justify-center gap-2">{IDEAS.map((t) => <button key={t} className="chip bg-slate-100 text-slate-700 hover:bg-brand-50" onClick={() => setEditing({ title: t })}>+ {t}</button>)}</div> : undefined} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {notes.map((n) => {
            const mine = n.created_by_member === me?.id;
            return (
              <article key={n.id} className={`card flex flex-col p-4 ${n.pinned ? "border-amber-200 bg-amber-50/40" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 font-bold">{n.pinned && <Pin size={14} className="text-amber-500" />} {n.title}</h3>
                  <div className="flex shrink-0 gap-1 text-slate-400">
                    <button onClick={() => void copy(n)} className="rounded p-1 hover:text-ink" aria-label="Copy note"><Copy size={14} /></button>
                    {canWrite && <button onClick={() => setEditing(n)} className="rounded p-1 hover:text-ink" aria-label="Edit note"><Pencil size={14} /></button>}
                    {canWrite && (mine || isOrganizer) && <button onClick={() => void remove(n)} className="rounded p-1 hover:text-red-500" aria-label="Delete note"><Trash2 size={14} /></button>}
                  </div>
                </div>
                {n.body && <p className="mt-2 flex-1 whitespace-pre-wrap break-words text-sm text-slate-700">{n.body}</p>}
                <p className="mt-3 text-[11px] text-slate-400">
                  {memberName(n.created_by_member)}
                  {n.updated_by_member ? ` · edited by ${memberName(n.updated_by_member)} ${timeAgo(n.updated_at)}` : ` · ${timeAgo(n.created_at)}`}
                </p>
              </article>
            );
          })}
        </div>
      )}
      {editing && <NoteEditor note={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function NoteEditor({ note, onClose }: { note: Partial<TripNote>; onClose: () => void }) {
  const { trip, reload } = useTripContext();
  const toast = useToast();
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body ?? "");
  const [pinned, setPinned] = useState(note.pinned ?? false);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await rpc("save_trip_note", { p_trip: trip!.id, p_note: note.id ?? null, p_title: title, p_body: body, p_pinned: pinned });
      toast(note.id ? "Note updated" : "Note added");
      await reload();
      onClose();
    } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title={note.id ? "Edit note" : "New note"}>
      <form onSubmit={save} className="space-y-4">
        <label className="block"><span className="label">Title</span><input className="input" autoFocus required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="block"><span className="label">Details</span><textarea className="input min-h-[140px]" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Anything the group needs to know" /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to the top</label>
        <p className="text-xs text-slate-500">Everyone in this trip can see and edit notes. Avoid passwords for important accounts.</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !title.trim()}>{busy && <Spinner />} Save</button>
        </div>
      </form>
    </Modal>
  );
}
