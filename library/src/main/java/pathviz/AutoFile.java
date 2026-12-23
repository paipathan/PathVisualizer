package pathviz;

import com.pedropathing.api.Paths;
import com.pedropathing.api.PoseFactory;
import com.pedropathing.math.Pose;
import com.pedropathing.paths.Path;
import com.pedropathing.utils.Angle;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One auto as drawn in the app, with its poses already turned to the alliance being played. */
final class AutoFile {
    static final class Step {
        String type;        // path, command or wait
        String name;        // path or command name
        double seconds;     // wait
        final List<Event> events = new ArrayList<>();
    }

    static final class Event {
        boolean zone;
        double at;          // marker
        String command;     // marker
        double from, to, speed; // zone
    }

    final String name;
    final Map<String, Pose> points = new LinkedHashMap<>();
    final Map<String, Path> paths = new LinkedHashMap<>();
    final List<Step> steps = new ArrayList<>();

    AutoFile(String name, Map<String, Object> json, PoseFactory poses) {
        this.name = name;
        Doc doc = new Doc(name + ".json", json);
        doc.checkVersion();
        for (Doc p : doc.list("points")) {
            points.put(p.string("name"), poses.of(p.number("x"), p.number("y"), p.number("heading")));
        }
        for (Doc p : doc.list("paths")) paths.put(p.string("name"), path(p, poses));
        for (Doc s : doc.list("steps")) steps.add(step(s));
    }

    /** Where the robot has to be placed: the first point of the first path the auto drives. */
    Pose startPose() {
        for (Step s : steps) if (s.type.equals("path")) return start(s.name);
        if (!points.isEmpty()) return points.values().iterator().next();
        throw new IllegalStateException(name + ".json has no points, so it has no start pose");
    }

    private final Map<String, Pose> starts = new LinkedHashMap<>();

    private Pose start(String path) {
        return starts.get(path);
    }

    private Pose point(Doc doc, String point) {
        Pose pose = points.get(point);
        if (pose == null) throw new IllegalStateException(doc.where + " uses a point that does not exist: " + point);
        return pose;
    }

    private Path path(Doc doc, PoseFactory poses) {
        List<String> names = doc.strings("points");
        if (names.size() < 2) throw doc.bad("points", "at least two points");
        Pose[] pts = new Pose[names.size()];
        for (int i = 0; i < pts.length; i++) pts[i] = point(doc, names.get(i));
        Path path = pts.length == 2 ? Paths.line(pts[0], pts[1]) : Paths.curve(pts);

        Doc heading = doc.object("heading");
        Pose entering = pts[0];
        switch (heading.oneOf("mode", "default", "linear", "constant", "tangent", "reverseTangent", "facing")) {
            case "linear": {
                Pose from = point(heading, heading.string("from"));
                path = path.linear(from, point(heading, heading.string("to")));
                entering = entering.withHeading(from.heading());
                break;
            }
            case "constant": {
                Pose hold = point(heading, heading.string("point"));
                path = path.constant(hold);
                entering = entering.withHeading(hold.heading());
                break;
            }
            case "tangent":
                path = path.tangent();
                entering = entering.withHeading(path.heading(0));
                break;
            case "reverseTangent":
                path = path.reverseTangent();
                entering = entering.withHeading(path.heading(0));
                break;
            case "facing":
                path = path.facingPoint(point(heading, heading.string("point")));
                entering = entering.withHeading(path.heading(0));
                break;
            default:
        }
        starts.put(doc.string("name"), entering);

        List<Doc> targets = new ArrayList<>(doc.list("headingTargets"));
        return targets.isEmpty() ? path : withTargets(path, targets, poses);
    }

    /** Reaches each target heading at its place along the path, turning the shorter way between them. */
    private static Path withTargets(Path path, List<Doc> targets, PoseFactory poses) {
        targets.sort(Comparator.comparingDouble(t -> t.number("at")));
        int n = targets.size() + 2;
        double[] at = new double[n];
        double[] heading = new double[n];
        heading[0] = path.heading(0);
        for (int i = 1; i < n - 1; i++) {
            at[i] = fraction(targets.get(i - 1), "at");
            heading[i] = poses.of(0, 0, targets.get(i - 1).number("degrees")).heading();
        }
        at[n - 1] = 1;
        heading[n - 1] = path.heading(1);

        return path.heading((curve, t) -> {
            double progress = curve.pathCompletion(t);
            int i = 0;
            while (i < n - 2 && progress > at[i + 1]) i++;
            double span = at[i + 1] - at[i];
            double u = span > 0 ? Math.min(1, Math.max(0, (progress - at[i]) / span)) : 1;
            return Angle.normalize(heading[i] + Angle.normalizeSigned(heading[i + 1] - heading[i]) * u);
        });
    }

    private Step step(Doc doc) {
        Step step = new Step();
        step.type = doc.oneOf("type", "path", "command", "wait");
        if (step.type.equals("wait")) {
            step.seconds = doc.number("seconds");
            if (step.seconds < 0) throw doc.bad("seconds", "zero or more");
            return step;
        }
        step.name = doc.string("name");
        if (!step.type.equals("path")) return step;
        if (!paths.containsKey(step.name)) throw new IllegalStateException(doc.where + " follows a path that does not exist: " + step.name);
        for (Doc e : doc.list("events")) {
            Event event = new Event();
            event.zone = e.oneOf("type", "marker", "zone").equals("zone");
            if (event.zone) {
                event.from = fraction(e, "from");
                event.to = fraction(e, "to");
                event.speed = fraction(e, "speed");
                if (event.speed == 0) throw e.bad("speed", "more than 0");
            } else {
                event.at = fraction(e, "at");
                event.command = e.string("command");
            }
            step.events.add(event);
        }
        return step;
    }

    private static double fraction(Doc doc, String key) {
        double v = doc.number(key);
        if (!(v >= 0 && v <= 1)) throw doc.bad(key, "between 0 and 1");
        return v;
    }
}
