package pathviz;

import com.pedropathing.algorithm.Foresight;
import com.pedropathing.config.ConfigVar;
import com.pedropathing.follower.Follower;
import com.pedropathing.ivy.Command;
import com.pedropathing.ivy.CommandBuilder;
import com.pedropathing.ivy.commands.Commands;
import com.pedropathing.ivy.groups.Groups;
import com.pedropathing.math.Vector2D;
import com.pedropathing.paths.Path;
import com.pedropathing.paths.curves.Curve;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.function.Supplier;

/** Fires markers and applies speed zones while a path is being followed. */
final class PathEvents {
    private static final class Marker {
        final double at;
        final Command command;
        boolean fired;

        Marker(double at, Command command) {
            this.at = at;
            this.command = command;
        }
    }

    private static final class Zone {
        final double from, to, speed;
        boolean engaged;

        Zone(double from, double to, double speed) {
            this.from = from;
            this.to = to;
            this.speed = speed;
        }
    }

    private final Supplier<Follower> follower;
    private final Path path;
    private final double leadSeconds;
    private final List<Marker> markers = new ArrayList<>();
    private final List<Zone> zones = new ArrayList<>();

    private ConfigVar<Double> speedLimit;
    private double normalLimit, appliedLimit;
    private double t;

    private PathEvents(Supplier<Follower> follower, Path path, double leadSeconds) {
        this.follower = follower;
        this.path = path;
        this.leadSeconds = leadSeconds;
    }

    /** Wraps {@code follow}, the command that drives {@code path}, with the step's events. */
    static Command wrap(Command follow, Supplier<Follower> follower, Path path, List<AutoFile.Event> events, double leadSeconds) {
        if (events.isEmpty()) return follow;
        PathEvents watcher = new PathEvents(follower, path, leadSeconds);
        for (AutoFile.Event e : events) {
            if (e.zone) watcher.zones.add(new Zone(e.from, e.to, e.speed));
            else watcher.markers.add(new Marker(e.at, free(PathVisualizer.namedCommand(e.command))));
        }
        watcher.markers.sort(Comparator.comparingDouble(m -> m.at));
        Command watch = new CommandBuilder()
                .setStart(watcher::start)
                .setExecute(watcher::update)
                .setEnd(end -> watcher.restore())
                .setDone(() -> false);
        return Groups.sequential(Groups.deadline(follow, watch), Commands.instant(watcher::fireRemaining));
    }

    /**
     * The command without its requirements. The auto already holds everything its steps use, so a
     * marker requiring one of them would cancel the rest of the auto. It also means a later step
     * does not interrupt a marker command that is still running.
     */
    private static Command free(Command command) {
        return new CommandBuilder()
                .setStart(command::start)
                .setExecute(command::execute)
                .setEnd(command::end)
                .setDone(command::done);
    }

    private void start() {
        t = 0;
        for (Marker m : markers) m.fired = false;
        for (Zone z : zones) z.engaged = false;
        speedLimit = null;
        if (!zones.isEmpty() && follower.get().algorithm() instanceof Foresight) {
            speedLimit = ((Foresight) follower.get().algorithm()).config.maxPathSpeed;
            normalLimit = appliedLimit = speedLimit.get();
        }
    }

    private void update() {
        Follower f = follower.get();
        Curve curve = path.curve;
        Vector2D position = f.pose().toVector2D();
        t = curve.closestParameter(position, t);
        double progress = curve.pathCompletion(t);
        double length = curve.length();
        double speed = Math.max(0, f.velocity().toVector2D().dot(curve.tangent(t)));

        double lead = length > 0 ? speed * leadSeconds / length : 0;
        for (Marker m : markers) if (progress + lead >= m.at) fire(m);

        if (speedLimit == null) return;
        Foresight foresight = (Foresight) f.algorithm();
        double decel = foresight.config.naturalForwardDeceleration.get();
        double top = foresight.config.maxAchievableForwardVelocity.get();
        double limit = normalLimit;
        for (Zone z : zones) {
            if (!z.engaged && progress < z.to) {
                // Start slowing early enough to be at the zone's speed when the zone begins.
                double target = z.speed * top;
                double braking = decel > 0 && speed > target ? (speed * speed - target * target) / (2 * decel) : 0;
                if ((z.from - progress) * length <= braking) z.engaged = true;
            }
            if (z.engaged && progress < z.to) limit = Math.min(limit, z.speed);
        }
        if (limit != appliedLimit) {
            speedLimit.set(limit);
            appliedLimit = limit;
        }
    }

    /** A path can end a little short of its last markers; they still have to happen. */
    private void fireRemaining() {
        for (Marker m : markers) fire(m);
    }

    private static void fire(Marker m) {
        if (m.fired) return;
        m.fired = true;
        m.command.schedule();
    }

    private void restore() {
        if (speedLimit != null && appliedLimit != normalLimit) {
            speedLimit.set(normalLimit);
            appliedLimit = normalLimit;
        }
    }
}
