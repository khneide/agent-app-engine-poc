$app.onServe().bindFunc((event) => {
    // The engine runs a foreground local service without a superuser setup wizard.
    event.installerFunc = null;
    return event.next();
});
