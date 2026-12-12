import { useSearchParams } from "react-router-dom";
import { Backpack, BedDouble, CalendarDays, ExternalLink, Images, Map, MapPinned, NotebookPen, Plug, Utensils, Vote } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { useTripContext } from "./TripLayout";
import { StayIdeas } from "./StayIdeas";
import { Itinerary } from "./Itinerary";
import { Packing } from "./Packing";
import { Polls } from "./Polls";
import { Photos } from "./Photos";
import { TripMap } from "./TripMap";
import { Notes } from "./Notes";

const SECTIONS = [
  { id: "itinerary", label: "Itinerary", icon: CalendarDays },
  { id: "map", label: "Map", icon: MapPinned },
  { id: "stays", label: "Stays", icon: BedDouble },
  { id: "polls", label: "Polls", icon: Vote },
  { id: "packing", label: "Packing", icon: Backpack },
  { id: "photos", label: "Photos", icon: Images },
  { id: "notes", label: "Notes", icon: NotebookPen },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

/**
 * Stage 6 travel tools. These need real providers (hotel booking APIs, a places API).
 * Until one is connected we never show invented hotels, prices or reservations. We only
 * link out to real search engines for the trip's destination.
 */
export default function Plan() {
  const { trip, packing, polls, pollVotes, stays, me, pins, photos, notes } = useTripContext();
  const [params, setParams] = useSearchParams();
  if (!trip) return null;
  const section = (SECTIONS.some((x) => x.id === params.get("section")) ? params.get("section") : "itinerary") as SectionId;
  const badge: Record<SectionId, number | null> = {
    itinerary: null,
    map: pins.length || null,
    photos: photos.length || null,
    notes: notes.length || null,
    stays: stays.length || null,
    polls: polls.filter((p) => p.status === "open" && !pollVotes.some((v) => v.poll_id === p.id && v.member_id === me?.id)).length || null,
    packing: packing.filter((p) => !p.claimed_by_member).length || null,
  };
  const q = encodeURIComponent(trip.destination);
  const cards = [
    {
      icon: Utensils, title: "Restaurants", status: "Provider not connected",
      body: "Nearby restaurants, cuisines, prices and group favorites need a places provider such as the Google Places API or Yelp Fusion.",
      link: { label: `Restaurants in ${trip.destination} on Google Maps`, href: `https://www.google.com/maps/search/restaurants+in+${q}` },
    },
    {
      icon: Map, title: "AI itinerary", status: "Coming with the AI key",
      body: "Itinerary suggestions, schedules and destination ideas will use the same AI connection as the expense assistant, as a Premium feature.",
      link: null,
    },
  ];
  return (
    <div>
      <PageHeader title="Plan your trip" subtitle="Your itinerary, map, places to stay, polls, packing list, photos and notes, all shared live with the group." />
      <div className="mb-6 flex gap-1 overflow-x-auto rounded-2xl bg-slate-100 p-1">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" onClick={() => setParams(id === "itinerary" ? {} : { section: id }, { replace: true })}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition ${section === id ? "bg-white text-brand shadow-sm" : "text-slate-600 hover:text-ink"}`}>
            <Icon size={15} /> {label}
            {badge[id] != null && <span className={`rounded-full px-1.5 text-[11px] ${section === id ? "bg-brand text-white" : "bg-slate-300 text-slate-700"}`}>{badge[id]}</span>}
          </button>
        ))}
      </div>
      {section === "itinerary" && <Itinerary />}
      {section === "stays" && <StayIdeas />}
      {section === "polls" && <Polls />}
      {section === "packing" && <Packing />}
      {section === "map" && <TripMap />}
      {section === "photos" && <Photos />}
      {section === "notes" && <Notes />}
      {section === "itinerary" && (
      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {cards.map(({ icon: Icon, title, status, body, link }) => (
          <div key={title} className="card flex flex-col p-6">
            <div className="flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand"><Icon size={22} /></div>
              <span className="chip bg-slate-100 text-slate-600"><Plug size={11} /> {status}</span>
            </div>
            <h3 className="mt-4 text-lg font-bold">{title}</h3>
            <p className="mt-1.5 flex-1 text-sm text-slate-600">{body}</p>
            {link && <a href={link.href} target="_blank" rel="noreferrer" className="btn-secondary mt-4 py-2 text-xs">{link.label} <ExternalLink size={13} /></a>}
          </div>
        ))}
      </div>
      )}
    </div>
  );
}
