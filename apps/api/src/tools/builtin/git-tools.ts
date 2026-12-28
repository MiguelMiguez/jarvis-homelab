import { Injectable } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { GitReposClient } from '../../integrations/git/git-repos.client.js';
import {
  NO_PARAMETERS,
  NoArguments,
  type ToolContext,
  type ToolDefinition,
  type ToolParametersSchema,
} from '../tool.types.js';

const REPO_NAME_PATTERN = /^[a-zA-Z0-9._-]{1,100}$/;

const REPO_PARAM = {
  type: 'string',
  minLength: 1,
  maxLength: 100,
  description: 'Nombre del repositorio dentro de GIT_REPOS_ROOT (obtener primero con git.list_repos).',
};

/** L0: list local read-only Git repositories under GIT_REPOS_ROOT. */
@Injectable()
export class GitListReposTool implements ToolDefinition<NoArguments> {
  readonly id = 'git.list_repos';
  readonly description = 'Lista los repositorios Git locales autorizados (solo lectura) con rama y cambios pendientes.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters = NO_PARAMETERS;
  readonly argsType = NoArguments;

  constructor(private readonly git: GitReposClient) {}

  isAvailable(): boolean {
    return this.git.configured;
  }

  async execute() {
    const repos = await this.git.listRepos();
    return { count: repos.length, repos };
  }
}

export class GitRepoArgs {
  @IsString()
  @Matches(REPO_NAME_PATTERN)
  repo!: string;
}

/** L0: inspect structure, detected stack, branch and latest commits of a repo. */
@Injectable()
export class GitRepoOverviewTool implements ToolDefinition<GitRepoArgs> {
  readonly id = 'git.repo_overview';
  readonly description = 'Muestra estructura de primer nivel, stack detectado, rama y últimos 5 commits de un repositorio Git local.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: { repo: REPO_PARAM },
    required: ['repo'],
    additionalProperties: false,
  };
  readonly argsType = GitRepoArgs;

  constructor(private readonly git: GitReposClient) {}

  isAvailable(): boolean {
    return this.git.configured;
  }

  execute(args: GitRepoArgs) {
    return this.git.repoOverview(args.repo);
  }
}

export class GitReadFileArgs {
  @IsString()
  @Matches(REPO_NAME_PATTERN)
  repo!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(300)
  path!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  startLine?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  endLine?: number;
}

/** L0: read a bounded line range of a non-sensitive file inside a repo. */
@Injectable()
export class GitReadFileTool implements ToolDefinition<GitReadFileArgs> {
  readonly id = 'git.read_file';
  readonly description =
    'Lee hasta 200 líneas de un archivo de texto dentro de un repositorio Git local (bloquea archivos sensibles como .env o claves).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      repo: REPO_PARAM,
      path: { type: 'string', minLength: 1, maxLength: 300, description: 'Ruta relativa dentro del repositorio.' },
      startLine: { type: 'integer', minimum: 1, description: 'Línea inicial (1 por defecto).' },
      endLine: { type: 'integer', minimum: 1, description: 'Línea final opcional (máx. 200 líneas por lectura).' },
    },
    required: ['repo', 'path'],
    additionalProperties: false,
  };
  readonly argsType = GitReadFileArgs;

  constructor(private readonly git: GitReposClient) {}

  isAvailable(): boolean {
    return this.git.configured;
  }

  execute(args: GitReadFileArgs) {
    return this.git.readFile(args.repo, args.path, args.startLine, args.endLine);
  }
}

export class GitRecentCommitsArgs {
  @IsString()
  @Matches(REPO_NAME_PATTERN)
  repo!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}

/** L0: list recent commits of a local repo. */
@Injectable()
export class GitRecentCommitsTool implements ToolDefinition<GitRecentCommitsArgs> {
  readonly id = 'git.recent_commits';
  readonly description = 'Lista los commits recientes de un repositorio Git local.';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      repo: REPO_PARAM,
      limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Cantidad de commits (1–30, por defecto 10).' },
    },
    required: ['repo'],
    additionalProperties: false,
  };
  readonly argsType = GitRecentCommitsArgs;

  constructor(private readonly git: GitReposClient) {}

  isAvailable(): boolean {
    return this.git.configured;
  }

  async execute(args: GitRecentCommitsArgs, _context: ToolContext) {
    const commits = await this.git.recentCommits(args.repo, args.limit ?? 10);
    return { repo: args.repo, count: commits.length, commits };
  }
}

export class GitDiffSummaryArgs {
  @IsString()
  @Matches(REPO_NAME_PATTERN)
  repo!: string;

  @IsOptional()
  @IsBoolean()
  staged?: boolean;
}

/** L0: inspect current git diff summary (excluding sensitive files). */
@Injectable()
export class GitDiffSummaryTool implements ToolDefinition<GitDiffSummaryArgs> {
  readonly id = 'git.diff_summary';
  readonly description =
    'Muestra el resumen y diff acotado de cambios locales (excluyendo archivos de secretos o credenciales).';
  readonly category = 'read' as const;
  readonly riskLevel = 'L0' as const;
  readonly requiredRoles = ['admin', 'member'] as const;
  readonly personal = true;
  readonly parameters: ToolParametersSchema = {
    type: 'object',
    properties: {
      repo: REPO_PARAM,
      staged: { type: 'boolean', description: 'Si es true, inspecciona cambios en staging (--staged).' },
    },
    required: ['repo'],
    additionalProperties: false,
  };
  readonly argsType = GitDiffSummaryArgs;

  constructor(private readonly git: GitReposClient) {}

  isAvailable(): boolean {
    return this.git.configured;
  }

  execute(args: GitDiffSummaryArgs) {
    return this.git.diffSummary(args.repo, args.staged === true);
  }
}

export const GIT_TOOLS = [
  GitListReposTool,
  GitRepoOverviewTool,
  GitReadFileTool,
  GitRecentCommitsTool,
  GitDiffSummaryTool,
];
