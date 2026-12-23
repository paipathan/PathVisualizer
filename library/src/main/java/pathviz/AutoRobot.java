package pathviz;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;

/**
 * Implement this on your robot class and every auto drawn in Path Visualizer shows up on the
 * Driver Station, for red and for blue.
 *
 * <p>With NextFTC that is all: the library finds your robot. Without it, add this to the class:
 *
 * <pre>
 * &#64;OpModeRegistrar
 * public static void autos(OpModeManager manager) {
 *     AutoOpModes.with(Robot::new).register(manager);
 * }
 * </pre>
 */
public interface AutoRobot {
    /**
     * Gets the robot ready for an auto when it is initialized: set up the hardware, call
     * {@link AutoBuilder#configure}, register the named commands, and set the robot's pose to
     * {@code AutoBuilder.startPose(auto)}. The library runs the auto itself.
     */
    void initAuto(String auto, boolean red, OpMode opMode);

    /** Runs over and over between init and start. */
    default void initLoop() {}

    /**
     * Runs over and over during the auto, before the commands. Update the follower and anything
     * else that needs it. Not used with NextFTC, which updates the robot and its mechanisms itself.
     */
    default void loop() {
        AutoBuilder.updateFollower();
    }
}
