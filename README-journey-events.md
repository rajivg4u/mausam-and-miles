# V4.3.4.3.2.2.6 — unified journey visualization
Baseline: a150cb2. Extract into project root, replacing files. No SQL, dependencies or worker changes.
Run npm run build, then npm run dev. Test one-way, return and full journey, overnight and meal-before-departure, dismiss/restore, preference changes, map selection, weather toggle and Explore Places regression.
Suggested times remain on the original schedule; estimated arrival adds suggested durations without rescheduling overnight or return departures. Confirmed stop selection/replanning is a later milestone. Before-departure meals and resume events share the relevant location marker. Coincident markers share a popup. Weather remains based on original schedule. Direction arrows are approximate geometry bearings.
