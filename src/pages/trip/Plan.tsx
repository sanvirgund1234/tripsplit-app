import { BedDouble, ExternalLink, Map, Plug, Utensils } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { useTripContext } from "./TripLayout";

/**
 * Stage 6 travel tools. These need real providers (hotel booking APIs, a places API).
 * Until one is connected we never show invented hotels, prices or reservations. We only
 * link out to real search engines for the trip's destination.
 */
export default function Plan() {
  const { trip } = useTripContext();
  if (!trip) return null;
  const q = encodeURIComponent(trip.destination);
  const cards = [
    {
      icon: BedDouble, title: "Hotels", status: "Provider not connected",
      body: "Searching real hotels, photos, room types, breakfast options and booking needs a booking provider such as Booking.com Demand API, Expedia Rapid or Amadeus. Until one is connected, TripSplit won't show hotel inventory or claim any booking.",
      link: { label: `Search hotels in ${trip.destination}`, href: `https://www.google.com/travel/hotels/${q}` },
    },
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
      <PageHeader title="Plan your trip" subtitle="Hotels, restaurants and itineraries — coming as providers are connected." />
      <div className="grid gap-5 md:grid-cols-3">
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
    </div>
  );
}
