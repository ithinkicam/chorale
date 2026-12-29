const NO_SESSION = "This terminal isn't running Claude Code, so there is no conversation to show. Use the terminal instead.";

export const claudeKinds = ["user", "assistant", "queued_command"];

export async function findClaudeTranscript({ address, home, hc, readTextFile }) {
  const { stdout } = await hc(["get", address, "--json"]);
  const pid = JSON.parse(stdout).foreground?.pid;
  if (!pid) return { note: NO_SESSION };
  let session;
  try {
    session = JSON.parse(await readTextFile(`${home}/.claude/sessions/${pid}.json`));
  } catch {
    return { note: NO_SESSION };
  }
  if (!session?.sessionId || !session?.cwd) return { note: NO_SESSION };
  const folder = session.cwd.replace(/[^A-Za-z0-9]/g, "-");
  return { path: `${home}/.claude/projects/${folder}/${session.sessionId}.jsonl`, sessionId: session.sessionId };
}

// Pictures, tool results and the program's own records can be many times the
// size of the conversation. They are cut down here, so the words still fit.
const words = String.raw`
 use strict;
 my ($path, $most, $only) = @ARGV;
 open my $file, "<", $path or die;
 my $window = 8000000;
 my $cut = (-s $file) > $window;
 if ($cut) {seek($file,-$window,2) or die; scalar <$file>;}
 sub short {
   my ($text) = @_;
   return $text if length($text) < 1200;
   $text = substr($text, 0, 1000);
   # Never end inside a coded or many-byte character.
   $text =~ s/\\(?:u[0-9A-Fa-f]{0,3})?$// if $text =~ /(?<!\\)(?:\\\\)*\\(?:u[0-9A-Fa-f]{0,3})?$/;
   $text =~ s/[\xC0-\xFF][\x80-\xBF]*$//;
   return $text;
 }
 # One string at a time. Perl gives up on a single pattern for a whole string
 # once it holds about 65,000 escapes, and then tries again from every quote.
 # With a field's name, only the strings in that field are cut.
 sub trimmed {
   my ($line, $field) = @_;
   my $at = 0;
   if ($field) {
     $at = index($line, "\"$field\":");
     return $line if $at < 0;
     $at += length($field) + 3;
   }
   my $out = substr($line, 0, $at);
   my $depth = 0;
   pos($line) = $at;
   while ($line =~ /\G([^"\[\]{}]*)(["\[\]{}])/gc) {
     my $mark = $2;
     $out .= $1 . $mark;
     if ($mark ne '"') {
       $depth += $mark =~ /[\[{]/ ? 1 : -1;
       last if $field && $depth < 1;
       next;
     }
     my $start = pos($line);
     1 while $line =~ /\G(?:[^"\\]+|\\.){1,1000}/gcs;
     $out .= short(substr($line, $start, pos($line) - $start));
     $out .= '"' if $line =~ /\G"/gc;
     last if $field && !$depth;
   }
   return $out . substr($line, pos($line));
 }
 my @rows;
 my $size = 0;
 while (<$file>) {
   next if $only && !/"type":"(?:$only)"/;
   s/"data":"[A-Za-z0-9+\/=]{1000,}"/"data":""/g;
   # Only the start of a tool's result is shown, and none of its input or of thinking.
   if (length > 4000 && (/"type":"tool_result"/ || (/"type":"(?:tool_use|thinking)"/ && !/"type":"text"/))) {
     $_ = trimmed($_);
   } elsif (length > 4000 && /"type":"PLANNER_RESPONSE"/) {
     # Antigravity keeps these beside the reply, which stays whole.
     $_ = trimmed(trimmed($_, "tool_calls"), "thinking");
   }
   if (length > $most / 2) {$cut = 1; next;}
   push @rows, $_;
   $size += length;
   while ($size > $most) {$size -= length(shift @rows); $cut = 1;}
 }
 print $cut ? "partial\n" : "full\n";
 print @rows;
 `;

/** The end of a conversation. `only` names the kinds of record to keep. */
export async function readTail({ path, bytes, exec, only }) {
  const { code, stdout } = await exec("/usr/bin/perl", ["-e", words, "--", path, String(bytes), (only ?? []).join("|")]);
  if (code !== 0) throw Error("Cannot read the conversation");
  const first = stdout.indexOf("\n") + 1;
  return { text: stdout.slice(first), truncated: stdout.startsWith("partial") };
}
