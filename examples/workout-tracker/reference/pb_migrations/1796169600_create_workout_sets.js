migrate((app) => {
    const sets = new Collection({
        type: "base",
        name: "workout_sets",
        fields: [
            { name: "date", type: "date", required: true },
            { name: "exercise", type: "text", required: true },
            { name: "repetitions", type: "number", required: true, min: 1, onlyInt: true },
            { name: "set_type", type: "select", required: true, maxSelect: 1, values: ["warm-up", "working"] },
        ],
        indexes: ["CREATE INDEX idx_workout_sets_date ON workout_sets (date)"],
    });
    app.save(sets);
}, (app) => {
    app.delete(app.findCollectionByNameOrId("workout_sets"));
});
