let redirectTargetRequests = 0;

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/redirect-count") {
      return Response.json(redirectTargetRequests);
    }

    const form = await request.formData();
    if (pathname === "/redirect") {
      return Response.redirect("https://fixture.invalid/target", 307);
    }
    if (pathname === "/target") {
      redirectTargetRequests += 1;
    }

    return Response.json({
      status: "no_win",
      holder_number: form.get("field_premium_bond_number"),
      header: "",
      tagline: "",
      history: [],
    });
  },
};
