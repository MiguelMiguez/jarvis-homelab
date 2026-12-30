import { AgentRegistry } from '../agents/agent-registry.js';
import { buildExecutionPlan } from './execution-planner.js';

describe('buildExecutionPlan', () => {
  const agents = new AgentRegistry();

  it('splits a 7-project batch into 4 staged_batch stages of at most 2 items', () => {
    const prompt = [
      'Creá exactamente estos 7 proyectos usando productivity.create_project con status "active":',
      '',
      '1. name: "ACA" | description: "Trabajo"',
      '2. name: "ARGSOFT" | description: "Emprendimiento"',
      '3. name: "Jarvis Homelab" | description: "Servidor"',
      '4. name: "UNaB" | description: "Carrera"',
      '5. name: "Portfolio" | description: "Búsqueda"',
      '6. name: "Game Dev" | description: "Ideas"',
      '7. name: "Hobbies" | description: "Ocio"',
    ].join('\n');

    const primary = agents.resolve('auto', prompt);
    const { plan, stageSpecs } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: primary,
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('staged_batch');
    expect(plan.totalStages).toBe(4);
    expect(plan.stages.map((s) => s.expectedMutations)).toEqual([2, 2, 2, 1]);
    expect(stageSpecs.get('stage_1')?.prompt).toContain('ACA');
    expect(stageSpecs.get('stage_1')?.prompt).not.toContain('Hobbies');
    expect(stageSpecs.get('stage_4')?.prompt).toContain('Hobbies');
    expect(stageSpecs.get('stage_1')?.isBatchStage).toBe(true);
  });

  it('keeps a 2-item batch as direct execution', () => {
    const prompt = [
      'Creá exactamente estos 2 proyectos:',
      '1. name: "ACA" | description: "Trabajo"',
      '2. name: "ARGSOFT" | description: "Startup"',
    ].join('\n');

    const { plan } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('direct');
    expect(plan.totalStages).toBe(1);
    expect(plan.stages[0]?.expectedMutations).toBe(2);
  });

  it('creates specialist-scoped staged_multi_objective plans for mixed numbered lists', () => {
    const prompt = [
      'Hacé estas 3 cosas en orden:',
      '1. Revisá el estado de los contenedores Docker',
      '2. Creá el proyecto ACA',
      '3. Guardá un recuerdo de que uso RTX 2060',
    ].join('\n');

    const { plan, stageSpecs } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('staged_multi_objective');
    expect(plan.totalStages).toBe(3);
    expect(plan.stages.map((s) => s.agentId)).toEqual(['homelab', 'productivity', 'memory']);
    expect(stageSpecs.get('stage_2')?.expectedMutations).toBe(1);
  });

  it('splits sequential prose spanning different domains', () => {
    const prompt = 'Primero revisá el backup en Docker y después creá una tarea en el proyecto Jarvis';

    const { plan } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('staged_multi_objective');
    expect(plan.totalStages).toBe(2);
    expect(plan.stages[0]?.agentId).toBe('homelab');
    expect(plan.stages[1]?.agentId).toBe('productivity');
  });

  it('keeps voice mode and tool-less turns direct', () => {
    const prompt = [
      'Creá estos 3 proyectos:',
      '1. name: "A"',
      '2. name: "B"',
      '3. name: "C"',
    ].join('\n');
    const primary = agents.resolve('auto', prompt);

    expect(
      buildExecutionPlan({ userMessage: prompt, primaryAgent: primary, recentUserMessages: [], hasTools: true, voiceMode: true, agents }).plan.strategy,
    ).toBe('direct');
    expect(
      buildExecutionPlan({ userMessage: prompt, primaryAgent: primary, recentUserMessages: [], hasTools: false, voiceMode: false, agents }).plan.strategy,
    ).toBe('direct');
  });

  it('splits research + Notion upload prompts with infinitive/subjunctive verbs into 2 stages', () => {
    const prompt = [
      'Quiero busques las ultimas noticias económicas argentinas y generame un resumen elaborado por la información que extraigas, el resumen debe tener como minimo 5 parrafos, como maximo 10.',
      'Este resumen lo vas a subir a una nueva página de notion y me vas a compartir el link',
    ].join('\n');

    const { plan } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('staged_multi_objective');
    expect(plan.totalStages).toBe(2);
    expect(plan.stages.map((s) => s.agentId)).toEqual(['research', 'workspace']);
  });

  it('propagates previous-stage domain context to follow-up clauses without explicit domain keywords', () => {
    const prompt = [
      'Hacé esto en orden:',
      '1. Buscá la página de arquitectura en Notion',
      '2. Después actualizá el título de esa página',
    ].join('\n');

    const { plan } = buildExecutionPlan({
      userMessage: prompt,
      primaryAgent: agents.resolve('auto', prompt),
      recentUserMessages: [],
      hasTools: true,
      voiceMode: false,
      agents,
    });

    expect(plan.strategy).toBe('staged_multi_objective');
    expect(plan.stages.map((s) => s.agentId)).toEqual(['workspace', 'workspace']);
  });
});
