$app.onServe().bindFunc((event) => {
    // A supervised local launch should never open the PocketBase setup wizard.
    event.installerFunc = null;
    return event.next();
});

routerAdd("GET", "/healthz", (event) => event.json(200, { status: "ok" }));

const localRequest = (event) => {
    const host = event.request.host;
    const origin = event.request.header.get("Origin");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (origin && origin !== "http://" + host)) {
        return event.noContent(403);
    }
    return event.next();
};

routerAdd("GET", "/{$}", (event) => {
    return require(`${__hooks}/web.js`).showWeek(event);
}, localRequest);

routerAdd("POST", "/sets", (event) => {
    return require(`${__hooks}/web.js`).logSet(event);
}, localRequest, $apis.bodyLimit(64 * 1024));

routerAdd("POST", "/mcp", (event) => {
    return require(`${__hooks}/mcp.js`).post(event);
}, localRequest, $apis.bodyLimit(64 * 1024));

routerAdd("GET", "/mcp", (event) => {
    event.response.header().set("Allow", "POST");
    return event.noContent(405);
}, localRequest);
