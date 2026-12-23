package pathviz;

import com.pedropathing.ivy.Scheduler;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;

import java.util.function.Supplier;

/** Runs a drawn auto on a robot that doesn't use NextFTC. */
final class DrawnAuto extends LinearOpMode {
    private final Supplier<? extends AutoRobot> robots;
    private final String auto;
    private final boolean red;

    DrawnAuto(Supplier<? extends AutoRobot> robots, String auto, boolean red) {
        this.robots = robots;
        this.auto = auto;
        this.red = red;
    }

    @Override
    public void runOpMode() {
        Scheduler.reset();
        try {
            AutoRobot robot = robots.get();
            robot.initAuto(auto, red, this);
            AutoBuilder.buildAuto(auto); // reports mistakes during init
            while (opModeInInit()) robot.initLoop();
            if (isStopRequested()) return;
            AutoBuilder.buildAuto(auto).schedule();
            while (opModeIsActive()) {
                robot.loop();
                Scheduler.execute();
            }
        } finally {
            Scheduler.reset();
        }
    }
}
