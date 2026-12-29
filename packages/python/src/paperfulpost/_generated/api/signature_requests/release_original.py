from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.error import Error
from ...models.original_release import OriginalRelease
from ...models.signature_request import SignatureRequest
from typing import cast



def _get_kwargs(
    id: str,
    *,
    body: OriginalRelease,

) -> dict[str, Any]:
    headers: dict[str, Any] = {}


    

    

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/v1/signature_requests/{id}/release_original".format(id=quote(str(id), safe=""),),
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Error | SignatureRequest | None:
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


def _build_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Response[Error | SignatureRequest]:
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
    body: OriginalRelease,

) -> Response[Error | SignatureRequest]:
    """ Release the original by mail

     Asks for a held original to be mailed to a US address by USPS Priority Mail with tracking. The
    release waits in result.original.release until the account user confirms it in the dashboard (with a
    fresh password or authenticator check), which charges the release fee and its postage. A new request
    replaces one not yet confirmed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (OriginalRelease):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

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
    body: OriginalRelease,

) -> Error | SignatureRequest | None:
    """ Release the original by mail

     Asks for a held original to be mailed to a US address by USPS Priority Mail with tracking. The
    release waits in result.original.release until the account user confirms it in the dashboard (with a
    fresh password or authenticator check), which charges the release fee and its postage. A new request
    replaces one not yet confirmed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (OriginalRelease):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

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
    body: OriginalRelease,

) -> Response[Error | SignatureRequest]:
    """ Release the original by mail

     Asks for a held original to be mailed to a US address by USPS Priority Mail with tracking. The
    release waits in result.original.release until the account user confirms it in the dashboard (with a
    fresh password or authenticator check), which charges the release fee and its postage. A new request
    replaces one not yet confirmed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (OriginalRelease):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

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
    body: OriginalRelease,

) -> Error | SignatureRequest | None:
    """ Release the original by mail

     Asks for a held original to be mailed to a US address by USPS Priority Mail with tracking. The
    release waits in result.original.release until the account user confirms it in the dashboard (with a
    fresh password or authenticator check), which charges the release fee and its postage. A new request
    replaces one not yet confirmed.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.
        body (OriginalRelease):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return (await asyncio_detailed(
        id=id,
client=client,
body=body,

    )).parsed
