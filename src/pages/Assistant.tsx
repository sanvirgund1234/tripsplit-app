import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, Send, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { callFunction, errorMessage, rpc } from "@/lib/supabase";
import { ErrorBox, PageHeader, Spinner, todayISO, useToast } from "@/components/ui";

interface Proposal { id: string; kind: "expense" | "payment_request"; trip_id: string; trip_name: string; summary: string; payload: Record<string, unknown> }
interface Msg { role: "user" | "assistant"; content: string; proposals?: (Proposal & { state?: "saved" | "canceled" | "saving" | "error"; error?: string })[] }

const EXAMPLES = [
  "Sarah paid $150 for the hotel. Split it between five people.",
  "John owes me $30 for dinner on our Miami trip.",
  "Show me everyone who owes money on the New York trip.",
  "How much did we spend on transportation?",
];

export default function Assistant() {
  const { user, ensureSession } = useAuth();
  const toast = useToast();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    setError(null);
    const next: Msg[] = [...messages, { role: "user", content: text.trim() }];
    setMessages(next); setInput(""); setBusy(true);
    try {
      await ensureSession();
      const res = await callFunction<{ reply: string; proposals: Proposal[] }>("assistant", {
        messages: next.map((m) => ({ role: m.role, content: m.content + (m.proposals?.length ? `\n[Proposals: ${m.proposals.map((p) => `${p.summary} -> ${p.state ?? "pending"}`).join("; ")}]` : "") })),
        today: todayISO(),
      });
      setMessages([...next, { role: "assistant", content: res.reply, proposals: res.proposals }]);
    } catch (e) {
      setError(errorMessage(e));
      setMessages(next);
    } finally { setBusy(false); }
  };

  const setProposal = (mi: number, pid: string, patch: Partial<Msg["proposals"] extends (infer P)[] | undefined ? P : never>) =>
    setMessages((ms) => ms.map((m, i) => (i !== mi ? m : { ...m, proposals: m.proposals?.map((p) => (p.id === pid ? { ...p, ...patch } : p)) })));

  const confirm = async (mi: number, p: Proposal) => {
    setProposal(mi, p.id, { state: "saving" });
    try {
      if (p.kind === "expense") await rpc("save_expense", p.payload);
      else await rpc("create_payment_request", p.payload);
      setProposal(mi, p.id, { state: "saved" });
      toast(p.kind === "expense" ? "Expense saved" : "Request sent");
    } catch (e) { setProposal(mi, p.id, { state: "error", error: errorMessage(e) }); }
  };

  const submit = (e: FormEvent) => { e.preventDefault(); void send(input); };

  return (
    <div className="mx-auto flex max-w-3xl flex-col px-4 py-10" style={{ minHeight: "calc(100vh - 4rem)" }}>
      <PageHeader title="AI Assistant" subtitle="Describe an expense or ask about balances. Nothing is saved until you confirm it." />
      {!user && <p className="mb-4 text-sm text-slate-500">The assistant works with your trips. <Link className="font-semibold text-brand" to="/trips/new">Create</Link> or <Link className="font-semibold text-brand" to="/join">join</Link> a trip first.</p>}

      <div className="card flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" style={{ maxHeight: "60vh", minHeight: "320px" }}>
          {messages.length === 0 && (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-mint-50 text-mint"><Sparkles /></div>
              <p className="mt-3 font-semibold">Try one of these</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {EXAMPLES.map((ex) => (
                  <button key={ex} onClick={() => void send(ex)} className="rounded-xl border border-slate-200 p-3 text-left text-sm hover:border-brand hover:bg-brand-50/40">{ex}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, mi) => (
            <div key={mi} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] ${m.role === "user" ? "rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-white" : ""}`}>
                {m.role === "assistant" ? (
                  <div className="space-y-3">
                    <div className="whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-4 py-2.5 text-sm">{m.content}</div>
                    {m.proposals?.map((p) => (
                      <div key={p.id} className="rounded-2xl border border-brand-100 bg-white p-4 shadow-card">
                        <div className="text-xs font-bold uppercase tracking-wide text-brand">{p.kind === "expense" ? "New expense" : "Payment request"} · {p.trip_name}</div>
                        <p className="mt-1.5 text-sm">{p.summary}</p>
                        {p.state === "saved" ? <p className="mt-3 text-sm font-semibold text-emerald-600"><Check size={14} className="inline" /> Saved. <Link className="underline" to={`/trips/${p.trip_id}/${p.kind === "expense" ? "expenses" : "payments"}`}>View</Link></p>
                          : p.state === "canceled" ? <p className="mt-3 text-sm text-slate-500">Canceled. Nothing was changed.</p>
                            : (
                              <>
                                {p.state === "error" && <p className="mt-2 text-sm text-red-600">{p.error}</p>}
                                <div className="mt-3 flex gap-2">
                                  <button className="btn-green py-2" disabled={p.state === "saving"} onClick={() => void confirm(mi, p)}>{p.state === "saving" ? <Spinner /> : <Check size={15} />} Confirm</button>
                                  <button className="btn-secondary py-2" disabled={p.state === "saving"} onClick={() => setProposal(mi, p.id, { state: "canceled" })}><X size={15} /> Cancel</button>
                                </div>
                              </>
                            )}
                      </div>
                    ))}
                  </div>
                ) : <span className="whitespace-pre-wrap text-sm">{m.content}</span>}
              </div>
            </div>
          ))}
          {busy && <div className="flex items-center gap-2 text-sm text-slate-500"><Spinner /> Thinking…</div>}
          <div ref={endRef} />
        </div>
        {error && <div className="px-4 pb-2"><ErrorBox message={error} /></div>}
        <form onSubmit={submit} className="flex gap-2 border-t border-slate-100 p-3">
          <input className="input" placeholder="e.g. Sarah paid $150 for the hotel, split between five people" value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} />
          <button className="btn-primary px-4" disabled={busy || !input.trim()} aria-label="Send"><Send size={16} /></button>
        </form>
      </div>
    </div>
  );
}
