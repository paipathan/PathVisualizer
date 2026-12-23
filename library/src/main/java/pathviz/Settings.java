package pathviz;

import com.pedropathing.api.PoseFactory;

import java.util.Map;

/** The parts of pathviz/settings.json that matter on the robot. */
final class Settings {
    enum Symmetry { ROTATE, MIRROR_X, MIRROR_Y, NONE }

    final double fieldSize;
    final boolean drawnRed;
    final Symmetry symmetry;
    final double eventLeadSeconds;
    final String redTeleop, blueTeleop; // null for none

    Settings(Map<String, Object> json) {
        Doc doc = new Doc("settings.json", json);
        doc.checkVersion();
        fieldSize = doc.number("fieldSize");
        drawnRed = doc.oneOf("drawnAlliance", "red", "blue").equals("red");
        eventLeadSeconds = doc.number("eventLeadSeconds");
        Doc teleops = doc.has("teleops") ? doc.object("teleops") : null;
        redTeleop = teleops == null || teleops.string("red").isEmpty() ? null : teleops.string("red");
        blueTeleop = teleops == null || teleops.string("blue").isEmpty() ? null : teleops.string("blue");
        switch (doc.oneOf("symmetry", "rotate", "mirrorX", "mirrorY", "none")) {
            case "rotate": symmetry = Symmetry.ROTATE; break;
            case "mirrorX": symmetry = Symmetry.MIRROR_X; break;
            case "mirrorY": symmetry = Symmetry.MIRROR_Y; break;
            default: symmetry = Symmetry.NONE;
        }
    }

    /** Turns coordinates as drawn into coordinates for the given alliance. */
    PoseFactory poses(boolean red) {
        PoseFactory drawn = PoseFactory.degrees();
        if (red == drawnRed) return drawn;
        double c = fieldSize / 2;
        switch (symmetry) {
            // The far side is this side turned half way round.
            case ROTATE: return drawn.map(p -> new com.pedropathing.math.Pose(2 * c - p.x(), 2 * c - p.y(), p.heading() + Math.PI));
            // The far side is this side in a mirror standing on x = center.
            case MIRROR_X: return drawn.map(p -> new com.pedropathing.math.Pose(2 * c - p.x(), p.y(), Math.PI - p.heading()));
            // The far side is this side in a mirror lying on y = center.
            case MIRROR_Y: return drawn.map(p -> new com.pedropathing.math.Pose(p.x(), 2 * c - p.y(), -p.heading()));
            default: return drawn;
        }
    }
}
