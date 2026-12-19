export interface RouteRegistrar {
    get(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    post(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
    delete(
        path: string,
        handler: (context: never) => unknown,
        options?: Record<string, unknown>,
    ): unknown
}
