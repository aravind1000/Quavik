import {assertConfiguration,evaluateJava} from './docker-java.mjs';

/**
 * Execution adapter contract. Implementations consume validated bounded source and
 * trusted immutable evaluators, returning factual outcomes or infrastructure errors.
 * An adapter must never infer acceptance from a learner report or editable tests.
 */
export class Runner {
  async evaluate(_job,_evaluator,_options={}) {
    throw new Error('No isolated execution adapter is configured');
  }
}

/** Disposable developer-host Docker adapter. Production is explicitly rejected. */
export class DevelopmentJavaRunner extends Runner {
  constructor(env=process.env) {
    super();
    assertConfiguration(env);
    this.env=env;
  }
  async evaluate(job,evaluator,{signal}={}) {
    return evaluateJava(job,evaluator,this.env,signal);
  }
}
