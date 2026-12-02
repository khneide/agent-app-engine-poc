const workouts = require(`${__hooks}/workouts.js`);

function today() {
    const now = new Date();
    // Default to the user's calendar day on this local, single-user deployment.
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function emptyForm(date, setType = "working", weightUnit = "lb") {
    return { date, exercise: "", repetitions: "", setType, weight: "", weightUnit };
}

function render(event, weekStarting, form, error = "", notice = "") {
    const partial = event.request.header.get("HX-Request") === "true";
    const report = workouts.weeklyReport(event.app, weekStarting);
    const html = $template.loadFiles(`${__hooks}/views/page.html`, `${__hooks}/views/workout.html`).render({
        fullPage: !partial, weekStarting, form, error, notice, report,
    });
    event.response.header().set("Cache-Control", "no-store");
    event.response.header().set("Vary", "HX-Request");
    return event.html(error ? 422 : 200, html);
}

function showWeek(event) {
    const date = today();
    const currentWeek = workouts.mondayOf(workouts.calendarDate(date));
    const selected = event.request.url.query().get("weekStarting") || currentWeek;
    const valid = workouts.isMonday(selected);
    const weekStarting = valid ? selected : currentWeek;
    const form = emptyForm(weekStarting === currentWeek ? date : weekStarting);
    return render(event, weekStarting, form, valid ? "" : "Choose a Monday for the start of the week.");
}

function logSet(event) {
    const form = {
        date: event.request.postFormValue("date"),
        exercise: event.request.postFormValue("exercise").trim(),
        repetitions: event.request.postFormValue("repetitions"),
        setType: event.request.postFormValue("setType"),
        weight: event.request.postFormValue("weight").trim(),
        weightUnit: event.request.postFormValue("weightUnit"),
    };
    const error = workouts.setError(form);
    if (error) {
        const selected = event.request.url.query().get("weekStarting");
        const weekStarting = workouts.isMonday(selected) ? selected : workouts.mondayOf(workouts.calendarDate(today()));
        return render(event, weekStarting, form, error);
    }
    workouts.saveSet(event.app, form);
    const weekStarting = workouts.mondayOf(workouts.calendarDate(form.date));
    const location = "/?weekStarting=" + weekStarting;
    if (event.request.header.get("HX-Request") !== "true") return event.redirect(303, location);
    event.response.header().set("HX-Replace-Url", location);
    return render(event, weekStarting, emptyForm(form.date, form.setType, form.weightUnit === "kg" ? "kg" : "lb"), "", "Set logged.");
}

module.exports = { showWeek, logSet };
