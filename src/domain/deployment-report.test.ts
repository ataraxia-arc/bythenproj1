import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  databaseSentence,
  enablementSentence,
  enforcementRecordBucket,
  interpretEnforcement,
  type DeploymentReport,
} from "./deployment-report.ts";

const hosted: DeploymentReport = {
  releaseId: "0123456789ab",
  credential: "present",
  hosted: true,
  database: "operational",
  publicLive: "disabled",
  enforcement: "recorded",
};

describe("deployment report", () => {
  it("keeps database states distinct", () => {
    assert.match(databaseSentence("absent"), /No database is configured/);
    assert.match(databaseSentence("unreachable"), /could not connect/);
    assert.match(databaseSentence("no-table"), /quota table is not there/);
    assert.match(databaseSentence("operational"), /quota table is present/);
  });

  it("does not treat a preview process as permission to enable public live", () => {
    assert.match(enablementSentence({ ...hosted, hosted: false }), /not a hosted deployment/);
  });

  it("refuses public live until enforcement is recorded", () => {
    assert.match(enablementSentence({ ...hosted, enforcement: "not-recorded" }), /cannot be enabled/);
    assert.match(enablementSentence(hosted), /still disabled/);
  });

  it("accepts only a postgres proof for this release, on two connections", () => {
    const proof = {
      release: "0123456789ab",
      engine: "postgres",
      admitted: true,
      denied: true,
      leased: true,
      connections: 2, race: true,
    };
    assert.equal(interpretEnforcement({ ...proof, race: false }, "0123456789ab"), "not-recorded");
    assert.equal(interpretEnforcement(proof, "0123456789ab"), "recorded");
    assert.equal(interpretEnforcement({ ...proof, release: "ffffffffffff" }, "0123456789ab"), "not-recorded");
    assert.equal(interpretEnforcement({ ...proof, engine: "pglite" }, "0123456789ab"), "not-recorded");
    assert.equal(interpretEnforcement({ ...proof, connections: 1 }, "0123456789ab"), "not-recorded");
    assert.equal(enforcementRecordBucket("0123456789ab"), "zverify:record:0123456789ab");
    assert.equal(enforcementRecordBucket("global"), null);
    assert.notEqual(enforcementRecordBucket("0123456789ab"), "global");
  });
});
