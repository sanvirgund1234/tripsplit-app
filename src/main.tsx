import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import "./index.css";
import { AuthProvider } from "./lib/auth";
import { PageLoader, ToastProvider } from "./components/ui";
import Layout from "./components/Layout";
import Home from "./pages/Home";
import { reportError } from "./lib/supabase";

const CreateTrip = lazy(() => import("./pages/CreateTrip"));
const JoinTrip = lazy(() => import("./pages/JoinTrip"));
const AcceptInvite = lazy(() => import("./pages/JoinTrip").then((m) => ({ default: m.AcceptInvite })));
const MyTrips = lazy(() => import("./pages/MyTrips"));
const TripLayout = lazy(() => import("./pages/trip/TripLayout"));
const Dashboard = lazy(() => import("./pages/trip/Dashboard"));
const Expenses = lazy(() => import("./pages/trip/Expenses"));
const Members = lazy(() => import("./pages/trip/Members"));
const Payments = lazy(() => import("./pages/trip/Payments"));
const Analytics = lazy(() => import("./pages/trip/Analytics"));
const Plan = lazy(() => import("./pages/trip/Plan"));
const Assistant = lazy(() => import("./pages/Assistant"));
const Settings = lazy(() => import("./pages/Settings"));
const Login = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Login })));
const AdminDashboard = lazy(() => import("./pages/admin/Admin"));
const AdminLogin = lazy(() => import("./pages/admin/Admin").then((m) => ({ default: m.AdminLogin })));
const Pricing = lazy(() => import("./pages/Static").then((m) => ({ default: m.Pricing })));
const Terms = lazy(() => import("./pages/Static").then((m) => ({ default: m.Terms })));
const Privacy = lazy(() => import("./pages/Static").then((m) => ({ default: m.Privacy })));
const Contact = lazy(() => import("./pages/Static").then((m) => ({ default: m.Contact })));
const Stays = lazy(() => import("./pages/Stays"));
const NotFound = lazy(() => import("./pages/Static").then((m) => ({ default: m.NotFound })));

window.addEventListener("unhandledrejection", (e) => reportError("unhandledrejection", e.reason));
window.addEventListener("error", (e) => reportError("window.error", e.error ?? e.message));

// GitHub Pages serves 404.html (a copy of index.html) for deep links, so client routing works on refresh.
const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={basename}>
      <AuthProvider>
        <ToastProvider>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<Home />} />
                <Route path="trips" element={<MyTrips />} />
                <Route path="trips/new" element={<CreateTrip />} />
                <Route path="trips/:tripId" element={<TripLayout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="expenses" element={<Expenses />} />
                  <Route path="members" element={<Members />} />
                  <Route path="payments" element={<Payments />} />
                  <Route path="analytics" element={<Analytics />} />
                  <Route path="plan" element={<Plan />} />
                </Route>
                <Route path="join" element={<JoinTrip />} />
                <Route path="join/:code" element={<JoinTrip />} />
                <Route path="invite/:token" element={<AcceptInvite />} />
                <Route path="stays" element={<Stays />} />
                <Route path="assistant" element={<Assistant />} />
                <Route path="settings" element={<Settings />} />
                <Route path="login" element={<Login />} />
                <Route path="pricing" element={<Pricing />} />
                <Route path="terms" element={<Terms />} />
                <Route path="privacy" element={<Privacy />} />
                <Route path="contact" element={<Contact />} />
                <Route path="admin" element={<AdminDashboard />} />
                <Route path="admin/login" element={<AdminLogin />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </Suspense>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
