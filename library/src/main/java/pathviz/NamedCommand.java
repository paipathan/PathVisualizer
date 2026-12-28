package pathviz;

import com.pedropathing.ivy.Command;
import com.pedropathing.ivy.CommandBuilder;
import com.pedropathing.ivy.behaviors.EndCondition;

/** One registered command, which an auto can use in several places. */
final class NamedCommand {
    private final Command command;
    private Object running;

    NamedCommand(Command command) {
        this.command = command;
    }

    /**
     * The command for one place in an auto. A marker's command can still be running when a later
     * step uses the same one; it then starts over there, instead of being run from both places.
     */
    Command use() {
        Object place = new Object();
        return new CommandBuilder()
                .requiring(command.requirements())
                .setPriority(command.priority())
                .setStart(() -> {
                    if (running != null) command.end(EndCondition.INTERRUPTED);
                    running = place;
                    command.start();
                })
                .setExecute(() -> { if (running == place) command.execute(); })
                .setDone(() -> running != place || command.done())
                .setEnd(end -> {
                    if (running != place) return;
                    running = null;
                    command.end(end);
                });
    }
}
