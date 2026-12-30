// Last-Line Deduper entry point (Node 22).
// All logic lives in impl.mjs; keeping this file a one-line import
// means Node type-strips almost nothing on each timed run. The
// implementation walks the input backwards and compacts kept
// lines in place at the end of the buffer.
import "./impl.mjs";
