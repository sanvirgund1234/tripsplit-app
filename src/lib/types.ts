export interface Trip {
  id: string; name: string; destination: string; start_date: string; end_date: string; currency: string;
  budget_cents: number | null; cover_photo_url: string | null; invite_code: string; require_approval: boolean;
  status: "active" | "pending_approval" | "rejected" | "archived"; created_by: string; created_at: string;
}
export interface Member {
  id: string; trip_id: string; user_id: string | null; display_name: string;
  role: "organizer" | "member"; status: "active" | "removed"; created_at: string;
  venmo?: string | null; cashapp?: string | null; paypal?: string | null;
}
export interface Expense {
  id: string; trip_id: string; description: string; amount_cents: number; currency: string; category: string;
  expense_date: string; notes: string | null; split_type: "equal" | "exact" | "percent"; created_by: string;
  updated_by: string | null; deleted_at: string | null; created_at: string; updated_at: string;
  receipt_path?: string | null;
  original_currency?: string | null; original_amount_cents?: number | null; fx_rate?: number | string | null; fx_source?: string | null;
  payers: { member_id: string; amount_cents: number }[];
  participants: { member_id: string; share_cents: number; percent: number | null }[];
}
export interface Payment {
  id: string; trip_id: string; from_member_id: string; to_member_id: string; amount_cents: number; currency: string;
  expense_id: string | null; method: "stripe" | "offline";
  status: "pending" | "awaiting_confirmation" | "succeeded" | "failed" | "canceled";
  note: string | null; created_by: string; verified_at: string | null; verified_by: string | null; created_at: string;
}
export interface PaymentRequest {
  id: string; trip_id: string; requester_member_id: string; payer_member_id: string; amount_cents: number;
  expense_id: string | null; message: string | null; status: "open" | "paid" | "canceled"; reminder_count: number;
  last_reminded_at: string | null; created_at: string;
}
export interface JoinRequest {
  id: string; trip_id: string; user_id: string; display_name: string; claim_member_id: string | null;
  status: "pending" | "approved" | "rejected"; created_at: string;
}
export interface Activity { id: number; trip_id: string; actor_user_id: string | null; action: string; details: Record<string, unknown>; created_at: string }
export interface Notification { id: string; trip_id: string | null; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
export interface Plan {
  id: string; name: string; description: string; price_cents: number; currency: string; billing_interval: "month" | "year";
  stripe_price_id: string | null; features: Record<string, boolean | number>; active: boolean; sort_order: number;
}
export interface StayIdea {
  id: string; trip_id: string; added_by_member: string; name: string;
  kind: "hotel" | "resort" | "motel" | "guest_house" | "hostel" | "apartment" | "other";
  address: string | null; lat: number | null; lon: number | null; website: string | null; booking_url: string | null;
  osm_id: string | null; price_cents: number | null; price_basis: "night" | "total" | null; price_source: string | null;
  price_checked_at: string | null; note: string | null; status: "idea" | "booked" | "removed"; created_at: string;
}
export interface StayVote { stay_id: string; trip_id: string; member_id: string }
export interface ItineraryItem {
  id: string; trip_id: string; day: string; start_time: string | null; title: string; location: string | null;
  notes: string | null; created_by_member: string; created_at: string;
}
export type PackingCategory = "clothes" | "toiletries" | "gear" | "documents" | "food" | "tech" | "other";
export interface PackingItem {
  id: string; trip_id: string; label: string; category: PackingCategory; claimed_by_member: string | null;
  packed: boolean; created_by_member: string; created_at: string;
}
export interface Poll {
  id: string; trip_id: string; question: string; allow_multiple: boolean; status: "open" | "closed";
  created_by_member: string; created_at: string;
}
export interface PollOption { id: string; poll_id: string; trip_id: string; label: string; sort_order: number }
export interface PollVote { poll_id: string; option_id: string; trip_id: string; member_id: string }
export interface CategoryBudget { trip_id: string; category: string; amount_cents: number }
export interface TripPhoto { id: string; trip_id: string; path: string; caption: string | null; uploaded_by_member: string; created_at: string }
export interface TripPin {
  id: string; trip_id: string; label: string; kind: "stay" | "food" | "activity" | "transport" | "other";
  lat: number; lon: number; address: string | null; note: string | null; created_by_member: string; created_at: string;
}
export interface TripNote {
  id: string; trip_id: string; title: string; body: string; pinned: boolean; created_by_member: string;
  updated_by_member: string | null; created_at: string; updated_at: string;
}
export interface ExpenseComment { id: string; trip_id: string; expense_id: string; member_id: string; body: string; created_at: string }
