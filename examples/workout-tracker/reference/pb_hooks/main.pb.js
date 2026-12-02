$app.onServe().bindFunc((event) => {
    // A supervised local launch should never open the PocketBase setup wizard.
    event.installerFunc = null;
    return event.next();
});

routerAdd("GET", "/healthz", (event) => event.json(200, { status: "ok" }));
