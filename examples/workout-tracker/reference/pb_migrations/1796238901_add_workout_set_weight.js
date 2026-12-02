migrate((app) => {
    const sets = app.findCollectionByNameOrId("workout_sets");
    sets.fields.add(new NumberField({ name: "weight", min: 0 }));
    sets.fields.add(new SelectField({ name: "weight_unit", maxSelect: 1, values: ["lb", "kg"] }));
    app.save(sets);
}, (app) => {
    const sets = app.findCollectionByNameOrId("workout_sets");
    sets.fields.removeByName("weight");
    sets.fields.removeByName("weight_unit");
    app.save(sets);
});
