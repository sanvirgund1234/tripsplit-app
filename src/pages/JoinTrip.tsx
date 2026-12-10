import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CalendarDays, Clock, MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { errorMessage, rpc } from "@/lib/supabase";
import { ErrorBox, formatDate, Notice, PageHeader, Spinner, useToast } from "@/components/ui";

interface Preview {
  trip_id: string; name: string; destination: string; start_date: string; end_date: string;
  require_approval?: boolean; already_member: boolean; pending_request?: boolean;
  open_spots: { id: string; display_name: string }[];
}

function JoinDetails({ preview, onJoin, busy, error }: {
  preview: Preview; busy: boolean; error: string | null;
  onJoin: (name: string, claim: string | null) => void;
}) {
  const { profile } = useAuth();
  const [claim, setClaim] = useState<string | null>(null);
  const [name, setName] = useState(profile?.display_name ?? "");
  return (
    <div className="card fade-in mt-6 p-6">
      <h2 className="text-xl font-extrabold">{preview.name}</h2>
      <div className="mt-2 flex flex-wrap gap-4 text-sm text-slate-600">
        <span className="flex items-center gap-1.5"><MapPin size={15} /> {preview.destination}</span>
        <span className="flex items-center gap-1.5"><CalendarDays size={15} /> {formatDate(preview.start_date)} – {formatDate(preview.end_date)}</span>
      </div>
      {preview.already_member ? (
        <div className="mt-5"><Notice tone="success">You're already in this trip. <Link className="font-semibold underline" to={`/trips/${preview.trip_id}`}>Open it</Link></Notice></div>
      ) : preview.pending_request ? (
        <div className="mt-5"><Notice><Clock size={14} className="mr-1 inline" /> Your request is waiting for the organizer's approval. You'll get a notification when you're in.</Notice></div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); onJoin(name, claim); }}>
          {preview.open_spots.length > 0 && (
            <div>
              <span className="label">Are you one of these people?</span>
              <div className="flex flex-wrap gap-2">
                {preview.open_spots.map((s) => (
                  <button type="button" key={s.id} onClick={() => setClaim(claim === s.id ? null : s.id)}
                    className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${claim === s.id ? "border-brand bg-brand text-white" : "border-slate-200 bg-white hover:border-brand"}`}>
                    {s.display_name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!claim && (
            <div>
              <label className="label" htmlFor="yourname">{preview.open_spots.length ? "…or enter your name" : "Your name"}</label>
              <input id="yourname" className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            </div>
          )}
          {preview.require_approval !== false && <p className="text-xs text-slate-500">The organizer approves new members before they can see the trip's expenses.</p>}
          {error && <ErrorBox message={error} />}
          <button className="btn-primary w-full py-3" disabled={busy}>{busy && <Spinner />} {preview.require_approval === false ? "Join trip" : "Request to join"}</button>
        </form>
      )}
    </div>
  );
}

export default function JoinTrip() {
  const params = useParams();
  const { ensureSession, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [code, setCode] = useState((params.code ?? "").toUpperCase().slice(0, 4));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lookup = async (c = code) => {
    setError(null); setPreview(null);
    if (!/^[A-Za-z]{4}$/.test(c)) return setError("Invite codes are 4 letters.");
    setBusy(true);
    try {
      await ensureSession();
      const p = await rpc<Preview | null>("lookup_trip_by_code", { p_code: c.toUpperCase() });
      if (!p) setError("We couldn't find an active trip with that code. Check the letters and try again.");
      else setPreview(p);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  useEffect(() => { if (params.code && params.code.length === 4) void lookup(params.code); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const join = async (name: string, claim: string | null) => {
    setBusy(true); setError(null);
    try {
      const r = await rpc<{ status: string; trip_id?: string }>("request_to_join", { p_code: code.toUpperCase(), p_display_name: name, p_claim_member_id: claim });
      await refreshProfile();
      if (r.status === "invalid") setError("That invite code is no longer valid.");
      else if (r.status === "pending") { toast("Request sent to the organizer"); setPreview((p) => p && { ...p, pending_request: true }); }
      else { toast("You joined the trip!"); navigate(`/trips/${r.trip_id}`); }
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      <PageHeader title="Join a trip" subtitle="Enter the 4-letter code the organizer shared with you." />
      <form className="card p-6" onSubmit={(e: FormEvent) => { e.preventDefault(); void lookup(); }}>
        <label className="label" htmlFor="code">Invite code</label>
        <div className="flex gap-2">
          <input id="code" className="input text-center font-display text-2xl font-extrabold uppercase tracking-[0.5em]" maxLength={4} autoComplete="off" autoCapitalize="characters"
            value={code} onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())} placeholder="ABCD" />
          <button className="btn-primary px-5" disabled={busy || code.length !== 4}>{busy && !preview ? <Spinner /> : "Find"}</button>
        </div>
        {error && !preview && <div className="mt-4"><ErrorBox message={error} /></div>}
      </form>
      {preview && <JoinDetails preview={preview} onJoin={join} busy={busy} error={error} />}
    </div>
  );
}

export function AcceptInvite() {
  const { token = "" } = useParams();
  const { ensureSession, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        await ensureSession();
        const p = await rpc<Preview | null>("preview_invitation", { p_token: token });
        if (!p) setError("This invite link is invalid, expired, or has been used too many times. Ask the organizer for a new one.");
        setPreview(p);
      } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
    })();
  }, [token, ensureSession]);

  const join = async (name: string, claim: string | null) => {
    setBusy(true); setError(null);
    try {
      const tripId = await rpc<string>("accept_invitation", { p_token: token, p_display_name: name, p_claim_member_id: claim });
      await refreshProfile();
      toast("You joined the trip!");
      navigate(`/trips/${tripId}`);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      <PageHeader title="You're invited" subtitle="This secure link adds you to the trip directly." />
      {loading && <div className="flex justify-center py-10"><Spinner /></div>}
      {!loading && error && !preview && <ErrorBox message={error} />}
      {preview && <JoinDetails preview={{ ...preview, require_approval: false }} onJoin={join} busy={busy} error={error} />}
    </div>
  );
}
