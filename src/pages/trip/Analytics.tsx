import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Lock } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import { hasFeature, useAuth } from "@/lib/auth";
import { EmptyState, formatDate, PageHeader, Stat } from "@/components/ui";
import { useTripContext } from "./TripLayout";

const PALETTE = ["#2563EB", "#10B981", "#F59E0B", "#8B5CF6", "#EC4899", "#06B6D4", "#64748B", "#EF4444", "#84CC16"];

function Locked({ title }: { title: string }) {
  return (
    <div className="card flex flex-col items-center justify-center p-8 text-center">
      <Lock className="text-slate-400" />
      <h3 className="mt-2 font-bold">{title}</h3>
      <p className="mt-1 text-sm text-slate-500">Detailed analytics are part of Premium.</p>
      <Link to="/pricing" className="btn-primary mt-4 py-2">See plans</Link>
    </div>
  );
}

export default function Analytics() {
  const { trip, expenses, members } = useTripContext();
  const { plan } = useAuth();
  if (!trip) return null;
  const advanced = hasFeature(plan, "advanced_analytics");
  const money = (c: number) => formatMoney(c, trip.currency);
  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);

  if (expenses.length === 0) {
    return <><PageHeader title="Analytics" /><EmptyState icon={<Lock />} title="No data yet" body="Charts appear once your group adds expenses." /></>;
  }

  const byCategory = CATEGORIES.map((c) => ({ name: c.label, cents: expenses.filter((e) => e.category === c.id).reduce((a, e) => a + e.amount_cents, 0) }))
    .filter((c) => c.cents > 0).sort((a, b) => b.cents - a.cents);

  const days = new Map<string, number>();
  for (const e of [...expenses].sort((a, b) => a.expense_date.localeCompare(b.expense_date))) days.set(e.expense_date, (days.get(e.expense_date) ?? 0) + e.amount_cents);
  let running = 0;
  const byDay = [...days].map(([d, cents]) => { running += cents; return { day: formatDate(d, { month: "short", day: "numeric" }), cents, running }; });

  const perPerson = members.map((m) => ({
    name: m.display_name,
    paid: expenses.reduce((a, e) => a + (e.payers.find((p) => p.member_id === m.id)?.amount_cents ?? 0), 0),
    share: expenses.reduce((a, e) => a + (e.participants.find((p) => p.member_id === m.id)?.share_cents ?? 0), 0),
  }));
  const biggest = [...expenses].sort((a, b) => b.amount_cents - a.amount_cents)[0];
  const tripDays = Math.max(1, Math.round((new Date(trip.end_date).getTime() - new Date(trip.start_date).getTime()) / 86400000) + 1);

  return (
    <div className="space-y-6">
      <PageHeader title="Analytics" subtitle={`Where the money went on ${trip.name}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total spent" value={money(total)} />
        <Stat label="Per person" value={money(Math.round(total / Math.max(members.length, 1)))} hint="Average share" />
        <Stat label="Per day" value={money(Math.round(total / tripDays))} hint={`${tripDays}-day trip`} />
        <Stat label="Biggest expense" value={money(biggest.amount_cents)} hint={biggest.description} />
      </div>

      {trip.budget_cents && (
        <div className="card p-5 sm:p-6">
          <div className="flex justify-between text-sm font-semibold"><span>Budget</span><span>{money(total)} / {money(trip.budget_cents)}</span></div>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full rounded-full ${total > trip.budget_cents ? "bg-rose-500" : "bg-mint"}`} style={{ width: `${Math.min(100, (total / trip.budget_cents) * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-500">{total > trip.budget_cents ? `${money(total - trip.budget_cents)} over budget` : `${money(trip.budget_cents - total)} left`}</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5 sm:p-6">
          <h2 className="font-bold">Spending by category</h2>
          <div className="mt-4 h-72">
            <ResponsiveContainer>
              <BarChart data={byCategory} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid horizontal={false} stroke="#F1F5F9" />
                <XAxis type="number" tickFormatter={(v) => money(Number(v))} fontSize={11} stroke="#94A3B8" />
                <YAxis type="category" dataKey="name" width={120} fontSize={12} stroke="#475569" />
                <Tooltip formatter={(v) => money(Number(v))} cursor={{ fill: "#F8FAFC" }} />
                <Bar dataKey="cents" name="Spent" radius={[0, 6, 6, 0]}>
                  {byCategory.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {advanced ? (
          <div className="card p-5 sm:p-6">
            <h2 className="font-bold">Spending over time</h2>
            <div className="mt-4 h-72">
              <ResponsiveContainer>
                <LineChart data={byDay} margin={{ right: 20 }}>
                  <CartesianGrid stroke="#F1F5F9" />
                  <XAxis dataKey="day" fontSize={11} stroke="#94A3B8" />
                  <YAxis tickFormatter={(v) => money(Number(v))} fontSize={11} stroke="#94A3B8" width={80} />
                  <Tooltip formatter={(v) => money(Number(v))} />
                  <Legend />
                  <Line type="monotone" dataKey="cents" name="That day" stroke="#2563EB" strokeWidth={2.5} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="running" name="Running total" stroke="#10B981" strokeWidth={2.5} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : <Locked title="Spending over time" />}
      </div>

      {advanced ? (
        <div className="card p-5 sm:p-6">
          <h2 className="font-bold">Paid vs. share, per person</h2>
          <div className="mt-4 h-80">
            <ResponsiveContainer>
              <BarChart data={perPerson} margin={{ right: 20 }}>
                <CartesianGrid vertical={false} stroke="#F1F5F9" />
                <XAxis dataKey="name" fontSize={12} stroke="#475569" />
                <YAxis tickFormatter={(v) => money(Number(v))} fontSize={11} stroke="#94A3B8" width={80} />
                <Tooltip formatter={(v) => money(Number(v))} cursor={{ fill: "#F8FAFC" }} />
                <Legend />
                <Bar dataKey="paid" name="Paid" fill="#2563EB" radius={[6, 6, 0, 0]} />
                <Bar dataKey="share" name="Their share" fill="#10B981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-slate-500">Paid the most: {[...perPerson].sort((a, b) => b.paid - a.paid)[0]?.name}</p>
        </div>
      ) : <Locked title="Paid vs. share per person" />}
    </div>
  );
}
