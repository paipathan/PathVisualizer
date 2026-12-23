package pathviz;

import static org.junit.Assert.*;

import com.pedropathing.ivy.Scheduler;
import com.pedropathing.ivy.commands.Commands;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import org.junit.Test;

/** The opmode for robots without NextFTC, on the SDK's real LinearOpMode. */
public class DrawnAutoTest {
    @Test public void makesANewRobotEachRunAndCleansUpWhenInitFails() {
        int[] made = {0};
        int[] ticks = {0};
        class Robot implements AutoRobot {
            Robot() { made[0]++; }
            @Override public void initAuto(String auto, boolean red, OpMode opMode) {
                assertEquals("Test", auto);
                assertTrue(red);
                assertNotNull(opMode);
                Scheduler.schedule(Commands.infinite(() -> ticks[0]++));
                Scheduler.execute();
                throw new IllegalStateException("no motor");
            }
        }
        DrawnAuto opMode = new DrawnAuto(Robot::new, "Test", true);
        for (int run = 1; run <= 2; run++) {
            try {
                opMode.runOpMode();
                fail();
            } catch (IllegalStateException e) {
                assertEquals("no motor", e.getMessage());
            }
            assertEquals(run, made[0]);
            int before = ticks[0];
            assertTrue(before > 0);
            Scheduler.execute();
            assertEquals("nothing keeps running", before, ticks[0]);
        }
    }
}
