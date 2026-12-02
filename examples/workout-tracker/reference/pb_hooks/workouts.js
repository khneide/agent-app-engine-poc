function calendarDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) {
        return null;
    }
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
}

function shiftDays(date, days) {
    const shifted = new Date(date.getTime());
    shifted.setUTCDate(shifted.getUTCDate() + days);
    return shifted.getUTCFullYear() > 9999 ? "9999-12-31" : shifted.toISOString().slice(0, 10);
}

function mondayOf(date) {
    return shiftDays(date, -((date.getUTCDay() + 6) % 7));
}

function isMonday(value) {
    const date = calendarDate(value);
    return date !== null && date.getUTCDay() === 1;
}

function setError(form) {
    if (!calendarDate(form.date)) return "Enter a valid date.";
    if (!form.exercise || Array.from(form.exercise).length > 5000) return "Enter an exercise of 1 to 5000 characters.";
    if (!/^\d+$/.test(form.repetitions) || !Number.isSafeInteger(Number(form.repetitions)) || Number(form.repetitions) < 1) {
        return "Enter a positive whole number of repetitions.";
    }
    if (form.setType !== "warm-up" && form.setType !== "working") return "Choose working or warm-up for the set type.";
    if (form.weight !== "") {
        const weight = Number(form.weight);
        if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(form.weight) || !Number.isFinite(weight) || weight < 0) {
            return "Enter a weight of zero or more.";
        }
        if (form.weightUnit !== "lb" && form.weightUnit !== "kg") return "Choose lb or kg for the weight.";
    }
    return "";
}

function saveSet(app, form) {
    const record = new Record(app.findCollectionByNameOrId("workout_sets"));
    record.set("date", form.date + " 00:00:00.000Z");
    record.set("exercise", form.exercise);
    record.set("repetitions", Number(form.repetitions));
    record.set("set_type", form.setType);
    if (form.weight !== "") {
        record.set("weight", Number(form.weight));
        record.set("weight_unit", form.weightUnit);
    }
    app.save(record);
}

function weeklyReport(app, monday) {
    const sunday = shiftDays(calendarDate(monday), 6);
    const records = app.findRecordsByFilter("workout_sets", "date >= {:start} && date <= {:end}", "-date,id", 0, 0, {
        start: monday + " 00:00:00.000Z",
        end: sunday + " 23:59:59.999Z",
    });
    const entries = records.map(record => {
        // PocketBase number fields default to zero. The unit marks an entered weight.
        const weightUnit = record.getString("weight_unit");
        return {
            date: record.getString("date").slice(0, 10),
            exercise: record.getString("exercise"),
            repetitions: record.getInt("repetitions"),
            setType: record.getString("set_type"),
            weight: weightUnit ? `${record.getFloat("weight")} ${weightUnit}` : "",
        };
    });
    return { entries, sunday, workingSets: entries.filter(entry => entry.setType === "working").length };
}

module.exports = { calendarDate, mondayOf, isMonday, setError, saveSet, weeklyReport };
