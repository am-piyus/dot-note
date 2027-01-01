// Public values. The publishable key only lets a signed-in person ask; the database decides.
window.DOTNOTE = {
  url: "https://hgtediugaizltwdtnusf.supabase.co",
  key: "sb_publishable_UMhb1PwSJpWs97_pJ6eqnQ_v3kNKZ3Q",
  // On this laptop the only allowed way back from Google is http://localhost:8791/callback.
  callback: location.hostname === "localhost" ? "callback" : "",
};
