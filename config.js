// Public values. The publishable key only lets a signed-in person ask; the database decides.
window.DOTNOTE = {
  url: "https://tyusfrpcqeholwwfkvzb.supabase.co",
  key: "sb_publishable_VHtdUZlWKyQIIBr_pXpqjg_Qs0Z5aPD",
  // On this laptop the only allowed way back from Google is http://localhost:8791/callback.
  callback: location.hostname === "localhost" ? "callback" : "",
};
