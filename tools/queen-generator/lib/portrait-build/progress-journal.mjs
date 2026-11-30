/** Serialize immutable snapshots so slow progress writes cannot replace a final
 * result. Observer callbacks enqueue without throwing; owners must flush before
 * publishing a terminal state and surface any durable-write failure.
 */
export function progressJournal(write) {
  let pending=Promise.resolve(),failure;
  return {
    record(value) {
      const snapshot=structuredClone(value);
      pending=pending.then(async()=>{
        if(failure)return;
        try {await write(snapshot);} catch(error) {failure=error;}
      });
    },
    async flush() {await pending;if(failure)throw failure;},
  };
}
