from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx2

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.error import Error
from ...models.signature_request import SignatureRequest
from ...models.signature_request_advance import SignatureRequestAdvance
from typing import cast



def _get_kwargs(
    id: str,
    *,
    body: SignatureRequestAdvance,

) -> dict[str, Any]:
    headers: dict[str, Any] = {}


    

    

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/v1/test_helpers/signature_requests/{id}/advance".format(id=quote(str(id), safe=""),),
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> Error | SignatureRequest | None:
    if response.status_code == 200:
        response_200 = SignatureRequest.from_dict(response.json())



        return response_200

    if 400 <= response.status_code <= 499:
        response_4xx = Error.from_dict(response.json())



        return response_4xx

    if 500 <= response.status_code <= 599:
        response_5xx = Error.from_dict(response.json())



        return response_5xx

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> Response[Error | SignatureRequest]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,
    body: SignatureRequestAdvance,

) -> Response[Error | SignatureRequest]:
    """ Advance a test signature request

     Test mode only (live keys get 404). Moves the request to the given status through every step the
    real path cannot skip, firing the same events, and fills result with a synthetic scan on completed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (SignatureRequestAdvance): A later status. completed takes an outcome (default
            signed); processing defaults to received and canceled to by_staff; awaiting_signer and
            requires_action need a status_detail.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        id=id,
body=body,

    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)

def sync(
    id: str,
    *,
    client: AuthenticatedClient | Client,
    body: SignatureRequestAdvance,

) -> Error | SignatureRequest | None:
    """ Advance a test signature request

     Test mode only (live keys get 404). Moves the request to the given status through every step the
    real path cannot skip, firing the same events, and fills result with a synthetic scan on completed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (SignatureRequestAdvance): A later status. completed takes an outcome (default
            signed); processing defaults to received and canceled to by_staff; awaiting_signer and
            requires_action need a status_detail.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return sync_detailed(
        id=id,
client=client,
body=body,

    ).parsed

async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,
    body: SignatureRequestAdvance,

) -> Response[Error | SignatureRequest]:
    """ Advance a test signature request

     Test mode only (live keys get 404). Moves the request to the given status through every step the
    real path cannot skip, firing the same events, and fills result with a synthetic scan on completed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (SignatureRequestAdvance): A later status. completed takes an outcome (default
            signed); processing defaults to received and canceled to by_staff; awaiting_signer and
            requires_action need a status_detail.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        id=id,
body=body,

    )

    response = await client.get_async_httpx_client().request(
        **kwargs
    )

    return _build_response(client=client, response=response)

async def asyncio(
    id: str,
    *,
    client: AuthenticatedClient | Client,
    body: SignatureRequestAdvance,

) -> Error | SignatureRequest | None:
    """ Advance a test signature request

     Test mode only (live keys get 404). Moves the request to the given status through every step the
    real path cannot skip, firing the same events, and fills result with a synthetic scan on completed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (SignatureRequestAdvance): A later status. completed takes an outcome (default
            signed); processing defaults to received and canceled to by_staff; awaiting_signer and
            requires_action need a status_detail.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return (await asyncio_detailed(
        id=id,
client=client,
body=body,

    )).parsed
